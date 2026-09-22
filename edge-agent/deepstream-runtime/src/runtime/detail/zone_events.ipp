GstPadProbeReturn branch_zone_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto& branch = *static_cast<WorkflowBranch*>(user_data);
  if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) return GST_PAD_PROBE_OK;
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  NvDsBatchMeta* batch = gst_buffer_get_nvds_batch_meta(buffer);
  if (!batch) return GST_PAD_PROBE_OK;

  for (NvDsMetaList* frames = batch->frame_meta_list; frames; frames = frames->next) {
    auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
    emit_preview_overlays(branch, frame);
    emit_primary_metadata(branch, frame);
  }
  if (branch.zones.empty()) return GST_PAD_PROBE_OK;

  for (NvDsMetaList* frames = batch->frame_meta_list; frames; frames = frames->next) {
    auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
    const int source_id = static_cast<int>(frame->source_id);
    auto zones = branch.zones.find(source_id);
    if (zones == branch.zones.end()) continue;
    // Object coordinates are in the MUX OUTPUT resolution, not the source's.
    // Normalising by frame->source_frame_width/height — which is what the v1
    // runtime does — squashes every anchor into the top-left
    // mux/source fraction of the unit square whenever the two differ, so a
    // zone drawn over the lower or right part of the frame can never be
    // entered. Measured directly: with a 1920x1080 source, a mux of 960x544
    // produced zero entries and a mux of 1920x1080 produced 46 from the same
    // clip and the same zone.
    const double frame_width = branch.mux_width > 0 ? branch.mux_width : 1;
    const double frame_height = branch.mux_height > 0 ? branch.mux_height : 1;
    // find, not operator[]: subscripting would INSERT on an unknown source_id
    // from the streaming thread, mutating a map the main loop also reads.
    auto camera_it = branch.camera_keys.find(source_id);
    if (camera_it == branch.camera_keys.end()) continue;
    const std::string& camera_key = camera_it->second;

    for (NvDsMetaList* objects = frame->obj_meta_list; objects; objects = objects->next) {
      auto* object = static_cast<NvDsObjectMeta*>(objects->data);
      // Every class declared by the model contract reaches metadata logic.
      // The previous class_id == 0 filter was a traffic-demo assumption and
      // silently discarded all non-zero classes in custom models.
      if (object->object_id == UNTRACKED_OBJECT_ID) continue;
      // Bottom-centre of the box: where the object meets the ground, which is
      // what a floor-plane zone is drawn against.
      const Point anchor{
          (object->rect_params.left + object->rect_params.width * 0.5) / frame_width,
          (object->rect_params.top + object->rect_params.height) / frame_height};

      for (const Zone& zone : zones->second) {
        TrackKey key{source_id, object->object_id, zone.id};
        TrackState& state = branch.tracks[key];
        const bool geometrically_inside = point_in_polygon(anchor, zone.polygon);
        const double boundary_distance = distance_to_polygon(anchor, zone.polygon);
        const bool now_inside = geometrically_inside && boundary_distance >= kZoneHysteresis;
        const bool now_outside = !geometrically_inside && boundary_distance >= kZoneHysteresis;
        const int min_frames = branch.min_track_frames;
        if (now_inside) {
          state.consecutive_inside++;
          state.consecutive_outside = 0;
          if (!state.inside && (state.armed || zone.trigger_mode == "occupancy") &&
              state.consecutive_inside >= min_frames) {
            state.inside = true;
            state.armed = false;
            // Capture the frame that actually produced this detection, matched
            // by the PTS carried through from the decoder, before anything
            // downstream can move on from it.
            std::string snapshot_path;
            auto snapshot_source = branch.snapshot_sources.find(source_id);
            if (snapshot_source != branch.snapshot_sources.end() && snapshot_source->second) {
              snapshot_path = write_snapshot_for_pts(*snapshot_source->second, frame->buf_pts);
            }
            emit_zone_event(branch, source_id, camera_key, zone, object,
                            frame_width, frame_height, snapshot_path, "entered");
            __atomic_add_fetch(&branch.events_emitted, 1, __ATOMIC_RELAXED);
          }
        } else if (now_outside) {
          state.consecutive_outside++;
          state.consecutive_inside = 0;
          if (state.inside) {
            const int exit_frames = std::max(min_frames, kMinimumExitFrames);
            if (state.consecutive_outside >= exit_frames) {
              emit_zone_event(branch, source_id, camera_key, zone, object,
                              frame_width, frame_height, "", "exited");
              __atomic_add_fetch(&branch.events_emitted, 1, __ATOMIC_RELAXED);
              state.inside = false;
              state.armed = true;
            }
          } else if (state.consecutive_outside >= min_frames) {
            state.armed = true;
          }
        } else {
          state.consecutive_inside = 0;
          state.consecutive_outside = 0;
        }
        state.last_frame = frame->frame_num;
      }
    }

    for (auto it = branch.tracks.begin(); it != branch.tracks.end();) {
      const bool same_source = std::get<0>(it->first) == source_id;
      const guint64 current_frame = static_cast<guint64>(std::max(frame->frame_num, 0));
      const bool stale =
          current_frame > it->second.last_frame + static_cast<guint64>(branch.stale_track_frames);
      if (same_source && stale) {
        // A track that goes stale while still confirmed inside a zone left
        // without ever crossing the boundary. Close its occupancy explicitly
        // so downstream entered/exited pairing does not latch forever.
        if (it->second.inside) {
          const std::string& lost_zone_id = std::get<2>(it->first);
          for (const Zone& zone : zones->second) {
            if (zone.id == lost_zone_id) {
              emit_zone_exit_for_lost_track(branch, source_id, camera_key, zone,
                                            std::get<1>(it->first));
              __atomic_add_fetch(&branch.events_emitted, 1, __ATOMIC_RELAXED);
              break;
            }
          }
        }
        it = branch.tracks.erase(it);
      } else {
        ++it;
      }
    }
    // Diagnostic counters. A track must be confirmed outside ("armed") before
    // an entry is legal, so armed==0 with tracks>0 means every object was
    // first seen already inside the zone — occupancy, which never fires. That
    // is the difference between "the zone is wrong" and "nothing entered", and
    // it is not otherwise visible from outside the process.
    gint64 armed = 0, inside = 0;
    for (const auto& [key, state] : branch.tracks) {
      if (state.armed) armed++;
      if (state.inside) inside++;
    }
    __atomic_store_n(&branch.tracked_count, static_cast<gint64>(branch.tracks.size()), __ATOMIC_RELAXED);
    __atomic_store_n(&branch.armed_count, armed, __ATOMIC_RELAXED);
    __atomic_store_n(&branch.inside_count, inside, __ATOMIC_RELAXED);
  }
  return GST_PAD_PROBE_OK;
}

// build_inference_chain creates this deployment's mux/infer/tracker/sink.
// batch_size is the number of cameras the branch watches; nvstreammux batches
// across them so one inference pass covers every camera in the Workflow.
