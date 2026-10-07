package media

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/pkg/storage"
	"archive/zip"
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/google/uuid"
)

var ErrNotFound = errors.New("not found")

type UseCase struct {
	repo    repository.MediaRepository
	storage *storage.S3
	bucket  string
}

func New(repo repository.MediaRepository, s3 *storage.S3, bucket string) *UseCase {
	return &UseCase{repo: repo, storage: s3, bucket: bucket}
}

// ── Datasets ─────────────────────────────────────────────────────────────────

func (uc *UseCase) CreateDataset(ctx context.Context, projectID, name, description, createdBy string) (*domain.Dataset, error) {
	d := &domain.Dataset{
		ProjectID:   projectID,
		Name:        name,
		Description: description,
		CreatedBy:   &createdBy,
	}
	if err := uc.repo.CreateDataset(ctx, d); err != nil {
		return nil, err
	}
	return d, nil
}

type DatasetWithCount struct {
	domain.Dataset
	ImageCount int `json:"image_count"`
}

func (uc *UseCase) ListDatasets(ctx context.Context, projectID string) ([]DatasetWithCount, error) {
	datasets, err := uc.repo.ListDatasets(ctx, projectID)
	if err != nil {
		return nil, err
	}
	if len(datasets) == 0 {
		return []DatasetWithCount{}, nil
	}
	ids := make([]string, len(datasets))
	for i, d := range datasets {
		ids[i] = d.ID
	}
	counts, err := uc.repo.CountImagesByDataset(ctx, ids)
	if err != nil {
		return nil, err
	}
	out := make([]DatasetWithCount, len(datasets))
	for i, d := range datasets {
		out[i] = DatasetWithCount{Dataset: d, ImageCount: counts[d.ID]}
	}
	return out, nil
}

func (uc *UseCase) GetDataset(ctx context.Context, id string) (*domain.Dataset, error) {
	d, err := uc.repo.GetDatasetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if d == nil {
		return nil, ErrNotFound
	}
	return d, nil
}

func (uc *UseCase) DeleteDataset(ctx context.Context, id string) error {
	return uc.repo.DeleteDataset(ctx, id)
}

// ── Labels ───────────────────────────────────────────────────────────────────

func (uc *UseCase) CreateLabel(ctx context.Context, projectID, name, color string) (*domain.Label, error) {
	var c *string
	if color != "" {
		c = &color
	}
	l := &domain.Label{ProjectID: projectID, Name: name, Color: c}
	if err := uc.repo.CreateLabel(ctx, l); err != nil {
		return nil, err
	}
	return l, nil
}

func (uc *UseCase) ListLabels(ctx context.Context, projectID string) ([]domain.Label, error) {
	return uc.repo.ListLabels(ctx, projectID)
}

func (uc *UseCase) UpdateLabel(ctx context.Context, id, name, color string) (*domain.Label, error) {
	var c *string
	if color != "" {
		c = &color
	}
	l := &domain.Label{ID: id, Name: name, Color: c}
	if err := uc.repo.UpdateLabel(ctx, l); err != nil {
		return nil, err
	}
	return l, nil
}

func (uc *UseCase) DeleteLabel(ctx context.Context, id string) error {
	return uc.repo.DeleteLabel(ctx, id)
}

// ── Images ───────────────────────────────────────────────────────────────────

// UploadImage uploads the binary to S3 first, then records metadata in DB.
// If the DB insert fails, the S3 object is cleaned up.
func (uc *UseCase) UploadImage(
	ctx context.Context,
	datasetID, filename, contentType string,
	size int64,
	r io.Reader,
) (*domain.Image, error) {
	key := newStorageKey()
	if err := uc.storage.Upload(ctx, key, contentType, size, r); err != nil {
		return nil, fmt.Errorf("upload to storage: %w", err)
	}
	img := &domain.Image{
		DatasetID:     datasetID,
		StorageKey:    key,
		StorageBucket: uc.bucket,
		ContentType:   &contentType,
		SizeBytes:     &size,
	}
	if filename != "" {
		img.Filename = &filename
	}
	if err := uc.repo.CreateImage(ctx, img); err != nil {
		_ = uc.storage.Delete(ctx, key)
		return nil, err
	}
	return img, nil
}

func (uc *UseCase) GetImage(ctx context.Context, id string) (*domain.Image, error) {
	img, err := uc.repo.GetImageByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if img == nil {
		return nil, ErrNotFound
	}
	return img, nil
}

func (uc *UseCase) ListImages(ctx context.Context, datasetID string, limit, offset int) ([]domain.ImageWithCount, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return uc.repo.ListImages(ctx, datasetID, limit, offset)
}

func (uc *UseCase) DatasetLabelStats(ctx context.Context, datasetID string) (*domain.DatasetLabelStats, error) {
	return uc.repo.DatasetLabelStats(ctx, datasetID)
}

func (uc *UseCase) DeleteImage(ctx context.Context, id string) error {
	img, err := uc.repo.GetImageByID(ctx, id)
	if err != nil {
		return err
	}
	if img != nil {
		_ = uc.storage.Delete(ctx, img.StorageKey)
	}
	return uc.repo.DeleteImage(ctx, id)
}

// StreamImageToStorage returns the storage key for direct streaming in the handler.
func (uc *UseCase) StreamImageToStorage(ctx context.Context, id string) (*domain.Image, error) {
	return uc.GetImage(ctx, id)
}

// ── Annotations ──────────────────────────────────────────────────────────────

type AnnotationInput struct {
	LabelID *string        `json:"label_id,omitempty"`
	BBox    *domain.BBox   `json:"bbox,omitempty"`
	Polygon []domain.Point `json:"polygon,omitempty"`
	Source  string         `json:"source"`
	JobID   *string        `json:"job_id,omitempty"`
}

func (uc *UseCase) GetAnnotations(ctx context.Context, imageID string) ([]domain.Annotation, error) {
	return uc.repo.ListAnnotations(ctx, imageID)
}

func (uc *UseCase) GetAnnotationsByJobID(ctx context.Context, jobID string) ([]domain.Annotation, error) {
	return uc.repo.ListAnnotationsByJobID(ctx, jobID)
}

func (uc *UseCase) UpdateSingleAnnotation(ctx context.Context, id string, input AnnotationInput) (*domain.Annotation, error) {
	src := input.Source
	if src == "" {
		src = "manual"
	}
	a := &domain.Annotation{
		ID:      id,
		LabelID: input.LabelID,
		BBox:    input.BBox,
		Polygon: input.Polygon,
		Source:  src,
	}
	if err := uc.repo.UpdateAnnotation(ctx, a); err != nil {
		return nil, err
	}
	return a, nil
}

func (uc *UseCase) DeleteSingleAnnotation(ctx context.Context, id string) error {
	return uc.repo.DeleteAnnotation(ctx, id)
}

// SaveAnnotations replaces all annotations for the image atomically.
func (uc *UseCase) SaveAnnotations(ctx context.Context, imageID string, items []AnnotationInput) ([]domain.Annotation, error) {
	out := make([]*domain.Annotation, len(items))
	ret := make([]domain.Annotation, len(items))
	for i, item := range items {
		src := item.Source
		if src == "" {
			src = "manual"
		}

		// Use Google UUID for predictable returning ids
		id := uuid.NewString()

		a := &domain.Annotation{
			ID:      id,
			ImageID: imageID,
			LabelID: item.LabelID,
			BBox:    item.BBox,
			Polygon: item.Polygon,
			Source:  src,
		}
		out[i] = a
		ret[i] = *a
	}

	if err := uc.repo.ReplaceAnnotations(ctx, imageID, out); err != nil {
		return nil, err
	}
	return ret, nil
}

// AddAnnotations appends annotations to an image without touching existing ones.
// Used by the pre-label (predict) worker flow, which should not wipe manual work.
func (uc *UseCase) AddAnnotations(ctx context.Context, imageID string, items []AnnotationInput) ([]domain.Annotation, error) {
	ret := make([]domain.Annotation, 0, len(items))
	for _, item := range items {
		src := item.Source
		if src == "" {
			src = "ai_assist"
		}
		a := &domain.Annotation{
			ImageID: imageID,
			LabelID: item.LabelID,
			BBox:    item.BBox,
			Polygon: item.Polygon,
			Source:  src,
			JobID:   item.JobID,
		}
		if err := uc.repo.CreateAnnotation(ctx, a); err != nil {
			return nil, err
		}
		ret = append(ret, *a)
	}
	return ret, nil
}

// ── Dataset Export (for training worker) ─────────────────────────────────────

type ExportLabel struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Index int    `json:"index"`
}

type ExportImage struct {
	ID          string `json:"id"`
	StorageKey  string `json:"storageKey"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	DownloadURL string `json:"downloadUrl"`
}

type ExportAnnotation struct {
	ID             string         `json:"id"`
	ImageID        string         `json:"imageId"`
	LabelID        string         `json:"labelId"`
	AnnotationType string         `json:"annotationType"`
	Geometry       map[string]any `json:"geometry"`
}

type DatasetExport struct {
	Labels      []ExportLabel      `json:"labels"`
	Images      []ExportImage      `json:"images"`
	Annotations []ExportAnnotation `json:"annotations"`
}

func (uc *UseCase) ExportDataset(ctx context.Context, datasetID string, s3 *storage.S3, bucket string) (*DatasetExport, error) {
	// Labels: query via dataset → project
	ds, err := uc.repo.GetDatasetByID(ctx, datasetID)
	if err != nil || ds == nil {
		return nil, errors.New("dataset not found")
	}
	labels, err := uc.repo.ListLabels(ctx, ds.ProjectID)
	if err != nil {
		return nil, err
	}
	labelMap := make(map[string]int, len(labels))
	exportLabels := make([]ExportLabel, len(labels))
	for i, l := range labels {
		labelMap[l.ID] = i
		exportLabels[i] = ExportLabel{ID: l.ID, Name: l.Name, Index: i}
	}

	// Images
	rawImages, err := uc.repo.ExportDatasetImages(ctx, datasetID)
	if err != nil {
		return nil, err
	}
	exportImages := make([]ExportImage, 0, len(rawImages))
	for _, img := range rawImages {
		url, err := s3.PresignedGetURL(ctx, bucket, img.StorageKey, 6*3600)
		if err != nil {
			url = ""
		}
		w, h := 0, 0
		if img.Width != nil {
			w = *img.Width
		}
		if img.Height != nil {
			h = *img.Height
		}
		exportImages = append(exportImages, ExportImage{
			ID:          img.ID,
			StorageKey:  img.StorageKey,
			Width:       w,
			Height:      h,
			DownloadURL: url,
		})
	}

	// Annotations
	rawAnns, err := uc.repo.ExportDatasetAnnotations(ctx, datasetID)
	if err != nil {
		return nil, err
	}
	exportAnns := make([]ExportAnnotation, 0, len(rawAnns))
	for _, a := range rawAnns {
		if a.LabelID == nil {
			continue
		}

		if len(a.PolygonBytes) > 0 {
			var polygon []domain.Point
			if err := json.Unmarshal(a.PolygonBytes, &polygon); err == nil && len(polygon) > 0 {
				annoType := "polygon_normalized"
				if len(polygon) == 1 {
					annoType = "point_normalized"
				}

				// Re-map points to a simple array of maps for consistent JSON
				pts := make([]map[string]float64, len(polygon))
				for i, p := range polygon {
					pts[i] = map[string]float64{"x": p.X, "y": p.Y}
				}

				exportAnns = append(exportAnns, ExportAnnotation{
					ID:             a.ID,
					ImageID:        a.ImageID,
					LabelID:        *a.LabelID,
					AnnotationType: annoType,
					Geometry: map[string]any{
						"points": pts,
					},
				})
				continue // Skip bbox check since it's a polygon/point
			}
		}

		if len(a.BBoxBytes) > 0 {
			var bbox domain.BBox
			if err := json.Unmarshal(a.BBoxBytes, &bbox); err == nil {
				exportAnns = append(exportAnns, ExportAnnotation{
					ID:             a.ID,
					ImageID:        a.ImageID,
					LabelID:        *a.LabelID,
					AnnotationType: "bounding_box_normalized",
					Geometry: map[string]any{
						"x": bbox.X,
						"y": bbox.Y,
						"w": bbox.W,
						"h": bbox.H,
					},
				})
			}
		}
	}

	return &DatasetExport{
		Labels:      exportLabels,
		Images:      exportImages,
		Annotations: exportAnns,
	}, nil
}

// ── YOLO Import ──────────────────────────────────────────────────────────────

type ImportResult struct {
	Imported           int `json:"imported"`
	Skipped            int `json:"skipped"`
	AnnotationsCreated int `json:"annotations_created"`
}

// ImportYolo unpacks a YOLO-format zip (data.yaml + images/ + labels/) into an
// existing dataset. Labels from data.yaml are created in the project if they
// don't already exist. All splits (train/valid/test) are merged into the one
// dataset — split info is discarded. Each image's .txt annotation file is
// imported as bbox annotations. Images without a corresponding .txt are
// imported with no annotations.
func (uc *UseCase) ImportYolo(ctx context.Context, datasetID, projectID, createdBy string, zipData []byte) (*ImportResult, error) {
	zr, err := zip.NewReader(bytes.NewReader(zipData), int64(len(zipData)))
	if err != nil {
		return nil, fmt.Errorf("invalid zip: %w", err)
	}

	// Parse data.yaml → ordered slice of class names
	classNames, err := parseDataYaml(zr)
	if err != nil {
		return nil, fmt.Errorf("data.yaml: %w", err)
	}

	// Ensure every class has a label row in the project; build classIdx→label map
	labelByIdx, err := uc.ensureYoloLabels(ctx, projectID, classNames)
	if err != nil {
		return nil, err
	}

	// Normalize all zip paths to forward slashes (Windows zips use backslashes)
	normalize := func(p string) string { return strings.ReplaceAll(p, "\\", "/") }

	// Index all label .txt files by their normalized zip path for O(1) lookup
	labelFileIdx := map[string]*zip.File{}
	for _, f := range zr.File {
		norm := normalize(f.Name)
		if strings.HasPrefix(norm, "labels/") && strings.HasSuffix(norm, ".txt") {
			labelFileIdx[norm] = f
		}
	}

	imageExts := map[string]string{
		".jpg": "image/jpeg", ".jpeg": "image/jpeg",
		".png": "image/png", ".bmp": "image/bmp",
		".webp": "image/webp",
	}

	result := &ImportResult{}
	for _, f := range zr.File {
		norm := normalize(f.Name)
		if f.FileInfo().IsDir() || strings.HasPrefix(filepath.Base(norm), ".") {
			continue
		}
		if !strings.HasPrefix(norm, "images/") {
			continue
		}
		ext := strings.ToLower(filepath.Ext(norm))
		ct, ok := imageExts[ext]
		if !ok {
			result.Skipped++
			continue
		}

		rc, err := f.Open()
		if err != nil {
			result.Skipped++
			continue
		}
		img, err := uc.UploadImage(ctx, datasetID, filepath.Base(norm), ct, int64(f.UncompressedSize64), rc)
		rc.Close()
		if err != nil {
			result.Skipped++
			continue
		}
		result.Imported++

		// images/train/001.jpg → labels/train/001.txt
		base := strings.TrimSuffix(norm, filepath.Ext(norm))
		labelPath := "labels/" + strings.TrimPrefix(base, "images/") + ".txt"
		lf, ok := labelFileIdx[labelPath]
		if !ok {
			continue
		}

		inputs, err := parseYoloTxt(lf, labelByIdx)
		if err != nil || len(inputs) == 0 {
			continue
		}
		if _, err := uc.SaveAnnotations(ctx, img.ID, inputs); err != nil {
			continue
		}
		result.AnnotationsCreated += len(inputs)
	}

	return result, nil
}

// ensureYoloLabels returns a map of classIdx → *domain.Label, creating any
// labels that don't yet exist in the project.
func (uc *UseCase) ensureYoloLabels(ctx context.Context, projectID string, classNames []string) (map[int]*domain.Label, error) {
	existing, err := uc.repo.ListLabels(ctx, projectID)
	if err != nil {
		return nil, err
	}
	byName := make(map[string]*domain.Label, len(existing))
	for i := range existing {
		byName[existing[i].Name] = &existing[i]
	}

	out := make(map[int]*domain.Label, len(classNames))
	for idx, name := range classNames {
		if l, ok := byName[name]; ok {
			out[idx] = l
			continue
		}
		l := &domain.Label{ProjectID: projectID, Name: name}
		if err := uc.repo.CreateLabel(ctx, l); err != nil {
			return nil, fmt.Errorf("create label %q: %w", name, err)
		}
		byName[name] = l
		out[idx] = l
	}
	return out, nil
}

// parseDataYaml extracts the ordered class name slice from data.yaml.
// Supports the standard Ultralytics format:
//
//	names:
//	  0: ClassName
//	  1: ClassName
func parseDataYaml(zr *zip.Reader) ([]string, error) {
	var yamlFile *zip.File
	for _, f := range zr.File {
		norm := strings.ReplaceAll(f.Name, "\\", "/")
		if norm == "data.yaml" || strings.HasSuffix(norm, "/data.yaml") {
			yamlFile = f
			break
		}
	}
	if yamlFile == nil {
		return nil, fmt.Errorf("data.yaml not found in zip")
	}

	rc, err := yamlFile.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()

	// Collect idx→name from "  N: Name" lines under the "names:" section
	nameMap := map[int]string{}
	maxIdx := -1
	inNames := false
	scanner := bufio.NewScanner(rc)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.TrimSpace(line) == "names:" {
			inNames = true
			continue
		}
		if inNames {
			// Any line that doesn't start with whitespace ends the names block
			if len(line) > 0 && line[0] != ' ' && line[0] != '\t' {
				inNames = false
				continue
			}
			trimmed := strings.TrimSpace(line)
			parts := strings.SplitN(trimmed, ":", 2)
			if len(parts) != 2 {
				continue
			}
			idx, err := strconv.Atoi(strings.TrimSpace(parts[0]))
			if err != nil {
				continue
			}
			name := strings.TrimSpace(parts[1])
			if name == "" {
				continue
			}
			nameMap[idx] = name
			if idx > maxIdx {
				maxIdx = idx
			}
		}
	}
	if maxIdx < 0 {
		return nil, fmt.Errorf("no class names found")
	}

	names := make([]string, maxIdx+1)
	for i := 0; i <= maxIdx; i++ {
		n, ok := nameMap[i]
		if !ok {
			return nil, fmt.Errorf("missing class index %d", i)
		}
		names[i] = n
	}
	return names, nil
}

// parseYoloTxt reads one YOLO label file and converts each line to an
// AnnotationInput. Lines that reference an unknown class index are skipped.
// Format: <class_idx> <cx> <cy> <w> <h>  (all normalized 0–1)
func parseYoloTxt(f *zip.File, labelByIdx map[int]*domain.Label) ([]AnnotationInput, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()

	var out []AnnotationInput
	scanner := bufio.NewScanner(rc)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 5 {
			continue
		}
		classIdx, err := strconv.Atoi(fields[0])
		if err != nil {
			continue
		}
		label, ok := labelByIdx[classIdx]
		if !ok {
			continue
		}
		cx, _ := strconv.ParseFloat(fields[1], 64)
		cy, _ := strconv.ParseFloat(fields[2], 64)
		w, _ := strconv.ParseFloat(fields[3], 64)
		h, _ := strconv.ParseFloat(fields[4], 64)

		lid := label.ID
		out = append(out, AnnotationInput{
			LabelID: &lid,
			BBox:    &domain.BBox{X: cx, Y: cy, W: w, H: h},
			Source:  "import",
		})
	}
	return out, scanner.Err()
}

func newStorageKey() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40 // version 4
	b[8] = (b[8] & 0x3f) | 0x80 // variant
	return fmt.Sprintf("images/%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}
