'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, IconButton, InputLabel, MenuItem, Paper, Select, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import DashboardCustomizeOutlinedIcon from '@mui/icons-material/DashboardCustomizeOutlined';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import {
  DashboardDefinition, DashboardWidget, DashboardWidgetType, EventAnalyticsPoint,
  EventCatalogEntry, ProjectDashboard, workflowApi,
} from '@/lib/workflowApi';
import { useAlertDialog } from '@/components/AlertDialog';

const COLORS = ['#1976d2', '#2e7d32', '#ed6c02', '#9c27b0', '#d32f2f', '#0288d1'];
const EMPTY_DEFINITION: DashboardDefinition = { schema_version: 1, global_filters: { time_range: '24h' }, widgets: [] };

const rangeDates = (range: string) => {
  const end = new Date(); const start = new Date(end);
  const hours: Record<string, number> = { '1h': 1, '6h': 6, '24h': 24, '7d': 168, '30d': 720 };
  start.setTime(end.getTime() - (hours[range] || 24) * 3600_000);
  return { start: start.toISOString(), end: end.toISOString() };
};
const cloneDefinition = (value?: DashboardDefinition): DashboardDefinition => value
  ? JSON.parse(JSON.stringify(value)) : JSON.parse(JSON.stringify(EMPTY_DEFINITION));

interface Props { projectKey: string; visible?: boolean; onDrillDown: (filter: { eventType?: string }) => void }

function AnalyticsWidget({ projectKey, widget, timeRange, onDrillDown }: { projectKey: string; widget: DashboardWidget; timeRange: string; onDrillDown: Props['onDrillDown'] }) {
  const [points, setPoints] = useState<EventAnalyticsPoint[]>([]); const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true; setLoading(true);
    workflowApi.queryEventAnalytics(projectKey, { ...rangeDates(timeRange), event_type: widget.event_type, schema_version: widget.schema_version, measure: widget.measure, measure_field: widget.measure_field, dimension: widget.dimension, time_bucket: widget.time_bucket, filters: widget.filters || [], limit: 100 })
      .then((result) => { if (active) setPoints(result.points || []); })
      .catch(() => { if (active) setPoints([]); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectKey, timeRange, widget]);
  if (loading) return <CenteredSpinner size={24} />;
  if (widget.type === 'kpi') return <Typography variant="h3" fontWeight={850}>{(points[0]?.value || 0).toLocaleString()}</Typography>;
  if (points.length === 0) return <Typography color="text.secondary">No Event data in this period.</Typography>;
  if (widget.type === 'pie') return <ResponsiveContainer width="100%" height={240}><PieChart><Pie data={points} dataKey="value" nameKey="key" outerRadius={86} label>{points.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer>;
  if (widget.type === 'line') return <ResponsiveContainer width="100%" height={240}><LineChart data={points}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="key" tick={{ fontSize: 11 }} /><YAxis /><Tooltip /><Line type="monotone" dataKey="value" stroke="#1976d2" strokeWidth={2} /></LineChart></ResponsiveContainer>;
  return <ResponsiveContainer width="100%" height={240}><BarChart data={points}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="key" tick={{ fontSize: 11 }} /><YAxis /><Tooltip /><Bar dataKey="value" fill="#1976d2" /></BarChart></ResponsiveContainer>;
}

function EventFeedWidget({ projectKey, widget }: { projectKey: string; widget: DashboardWidget }) {
  const [events, setEvents] = useState<Awaited<ReturnType<typeof workflowApi.listEvents>>['data']>([]);
  const [image, setImage] = useState(''); const [loading, setLoading] = useState(true);
  useEffect(() => { let active=true; setLoading(true); workflowApi.listEvents(projectKey,{eventType:widget.event_type,limit:widget.type==='latest_evidence'?1:10}).then(async(result)=>{if(!active)return;setEvents(result.data||[]);if(widget.type==='latest_evidence'&&result.data?.[0]){const evidence=await workflowApi.listEventEvidence(projectKey,result.data[0].event_id);if(active)setImage(evidence.find((item)=>item.kind==='object_crop')?.url||evidence.find((item)=>item.kind==='snapshot')?.url||'');}}).finally(()=>{if(active)setLoading(false);});return()=>{active=false};},[projectKey,widget]);
  if(loading)return <CenteredSpinner size={24}/>;
  if(!events.length)return <Typography color="text.secondary">No matching Events.</Typography>;
  if(widget.type==='latest_evidence'){const event=events[0];return <Stack gap={1}>{image?<Box component="img" src={image} alt="Latest Event evidence" sx={{width:'100%',height:220,objectFit:'contain',bgcolor:'black',borderRadius:1}}/>:<Box sx={{height:180,display:'grid',placeItems:'center',bgcolor:'action.hover'}}><Typography color="text.secondary">No image evidence</Typography></Box>}<Typography variant="body2">{new Date(event.occurred_at).toLocaleString()} · {event.edge_name||event.edge_key}</Typography></Stack>}
  return <Stack divider={<Box sx={{borderTop:'1px solid',borderColor:'divider'}}/>}>{events.map((event)=><Stack key={event.event_id} direction="row" justifyContent="space-between" py={1} gap={1}><Box><Typography variant="body2" fontWeight={700}>{event.event_type}</Typography><Typography variant="caption" color="text.secondary">{event.edge_name||event.edge_key} · {typeof event.payload?.camera_key==='string'?event.payload.camera_key:'No camera'}</Typography></Box><Typography variant="caption">{new Date(event.occurred_at).toLocaleString()}</Typography></Stack>)}</Stack>;
}

export default function ProjectDashboardsTab({ projectKey, visible, onDrillDown }: Props) {
  const { showAlert, dialog } = useAlertDialog();
  const [dashboards, setDashboards] = useState<ProjectDashboard[]>([]); const [selectedId, setSelectedId] = useState('');
  const [definition, setDefinition] = useState<DashboardDefinition>(cloneDefinition()); const [catalog, setCatalog] = useState<EventCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true); const [editing, setEditing] = useState(false); const [saving, setSaving] = useState(false);
  const [dashboardDialog, setDashboardDialog] = useState(false); const [widgetDialog, setWidgetDialog] = useState(false);
  const [dashboardName, setDashboardName] = useState(''); const [dashboardDescription, setDashboardDescription] = useState('');
  const [widgetForm, setWidgetForm] = useState<DashboardWidget>({ id: '', type: 'kpi', title: '', measure: 'count', width: 4 });
  const selected = dashboards.find((item) => item.id === selectedId);

  const load = useCallback(async () => {
    setLoading(true);
    try { const [items, entries] = await Promise.all([workflowApi.listDashboards(projectKey), workflowApi.getEventCatalog(projectKey)]); setDashboards(items || []); setCatalog(entries || []); setSelectedId((current) => current && items.some((x) => x.id === current) ? current : items[0]?.id || ''); }
    catch (error) { await showAlert(error instanceof Error ? error.message : 'Failed to load dashboards.'); }
    finally { setLoading(false); }
  }, [projectKey, showAlert]);
  useEffect(() => { if (visible !== false) void load(); }, [load, visible]);
  useEffect(() => { const item = dashboards.find((x) => x.id === selectedId); if (item) { setDefinition(cloneDefinition(item.definition)); setDashboardName(item.name); setDashboardDescription(item.description || ''); setEditing(false); } }, [dashboards, selectedId]);

  const eventFields = useMemo(() => catalog.find((entry) => entry.event_type === widgetForm.event_type && entry.schema_version === (widgetForm.schema_version || 1))?.fields || [], [catalog, widgetForm.event_type, widgetForm.schema_version]);
  const openAddWidget = () => { const first = catalog[0]; setWidgetForm({ id: crypto.randomUUID(), type: 'kpi', title: 'Event count', event_type: first?.event_type, schema_version: first?.schema_version || 1, measure: 'count', width: 4 }); setWidgetDialog(true); };
  const saveWidget = () => { if (!widgetForm.title.trim()) return; setDefinition((current) => ({ ...current, widgets: [...current.widgets.filter((w) => w.id !== widgetForm.id), { ...widgetForm, title: widgetForm.title.trim() }] })); setWidgetDialog(false); setEditing(true); };
  const saveDashboard = async () => { if (!selected) return; setSaving(true); try { const updated = await workflowApi.updateDashboard(projectKey, selected.id, { name: dashboardName, description: dashboardDescription, definition }); setDashboards((items) => items.map((x) => x.id === updated.id ? updated : x)); setEditing(false); } catch (error) { await showAlert(error instanceof Error ? error.message : 'Failed to save dashboard.'); } finally { setSaving(false); } };
  const createDashboard = async () => { if (!dashboardName.trim()) return; setSaving(true); try { const created = await workflowApi.createDashboard(projectKey, { name: dashboardName.trim(), description: dashboardDescription.trim(), definition: cloneDefinition() }); setDashboards((items) => [created, ...items]); setSelectedId(created.id); setDashboardDialog(false); } catch (error) { await showAlert(error instanceof Error ? error.message : 'Failed to create dashboard.'); } finally { setSaving(false); } };
  const removeDashboard = async () => { if (!selected || !window.confirm(`Delete dashboard “${selected.name}”?`)) return; await workflowApi.deleteDashboard(projectKey, selected.id); setDashboards((items) => items.filter((x) => x.id !== selected.id)); setSelectedId(''); };
  const moveWidget = (source: string, target: string) => setDefinition((current) => { const items=[...current.widgets]; const from=items.findIndex((x)=>x.id===source),to=items.findIndex((x)=>x.id===target); if(from<0||to<0)return current; const [item]=items.splice(from,1);items.splice(to,0,item);return{...current,widgets:items}; });

  if (loading) return <CenteredSpinner />;
  return <Box>
    <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" gap={1.5} mb={2}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <FormControl size="small" sx={{ minWidth: 260 }}><InputLabel>Dashboard</InputLabel><Select label="Dashboard" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>{dashboards.map((item) => <MenuItem key={item.id} value={item.id}>{item.name}</MenuItem>)}</Select></FormControl>
        {selected && <FormControl size="small" sx={{ minWidth: 130 }}><InputLabel>Time range</InputLabel><Select label="Time range" value={definition.global_filters.time_range} onChange={(e) => { setDefinition((d) => ({ ...d, global_filters: { time_range: e.target.value } })); setEditing(true); }}>{['1h','6h','24h','7d','30d'].map((v)=><MenuItem key={v} value={v}>{v}</MenuItem>)}</Select></FormControl>}
      </Stack>
      <Stack direction="row" gap={1}><Button variant="outlined" startIcon={<AddIcon />} onClick={() => { setDashboardName(''); setDashboardDescription(''); setDashboardDialog(true); }}>New dashboard</Button>{selected && <><Button variant="outlined" startIcon={<AddIcon />} onClick={openAddWidget}>Add widget</Button><Button variant="contained" startIcon={<SaveOutlinedIcon />} disabled={!editing || saving} onClick={() => void saveDashboard()}>Save</Button><IconButton color="error" onClick={() => void removeDashboard()}><DeleteOutlineIcon /></IconButton></>}</Stack>
    </Stack>
    {!selected ? <Paper variant="outlined" sx={{ py: 10, textAlign: 'center' }}><DashboardCustomizeOutlinedIcon sx={{ fontSize: 52, color: 'text.disabled' }} /><Typography variant="h6">Create your first Project Dashboard</Typography><Typography color="text.secondary">Build widgets from retained Workflow Events without writing SQL.</Typography></Paper> : <>
      <Box mb={2}><TextField variant="standard" value={dashboardName} onChange={(e)=>{setDashboardName(e.target.value);setEditing(true);}} inputProps={{style:{fontSize:22,fontWeight:800}}} /><Typography color="text.secondary">{dashboardDescription || 'Custom Event analytics dashboard'}</Typography></Box>
      <Box sx={{ display:'grid',gridTemplateColumns:'repeat(12,minmax(0,1fr))',gap:2 }}>
        {definition.widgets.map((widget) => <Card key={widget.id} draggable onDragStart={(e)=>e.dataTransfer.setData('widget-id',widget.id)} onDragOver={(e)=>e.preventDefault()} onDrop={(e)=>{moveWidget(e.dataTransfer.getData('widget-id'),widget.id);setEditing(true);}} variant="outlined" sx={{ gridColumn:{xs:'span 12',md:`span ${widget.width || 4}`},minHeight:widget.type==='kpi'?180:330 }}><CardContent><Stack direction="row" alignItems="center" mb={1}><DragIndicatorIcon color="disabled" /><Typography fontWeight={800} flex={1}>{widget.title}</Typography><Chip size="small" label={widget.event_type || 'All Events'} /><IconButton size="small" onClick={()=>{setWidgetForm(widget);setWidgetDialog(true);}}><EditOutlinedIcon fontSize="small" /></IconButton><IconButton size="small" color="error" onClick={()=>{setDefinition((d)=>({...d,widgets:d.widgets.filter((x)=>x.id!==widget.id)}));setEditing(true);}}><DeleteOutlineIcon fontSize="small" /></IconButton></Stack>{widget.type==='table'||widget.type==='latest_evidence'?<EventFeedWidget projectKey={projectKey} widget={widget}/>:<AnalyticsWidget projectKey={projectKey} widget={widget} timeRange={definition.global_filters.time_range} onDrillDown={onDrillDown} />}<Button size="small" endIcon={<OpenInNewIcon />} onClick={()=>onDrillDown({eventType:widget.event_type})}>View Events</Button></CardContent></Card>)}
      </Box>
    </>}
    <Dialog open={dashboardDialog} onClose={()=>setDashboardDialog(false)} fullWidth maxWidth="sm"><DialogTitle>New dashboard</DialogTitle><DialogContent><Stack gap={2} mt={1}><TextField label="Name" required value={dashboardName} onChange={(e)=>setDashboardName(e.target.value)} /><TextField label="Description" multiline minRows={2} value={dashboardDescription} onChange={(e)=>setDashboardDescription(e.target.value)} /></Stack></DialogContent><DialogActions><Button onClick={()=>setDashboardDialog(false)}>Cancel</Button><Button variant="contained" disabled={!dashboardName.trim()||saving} onClick={()=>void createDashboard()}>Create</Button></DialogActions></Dialog>
    <Dialog open={widgetDialog} onClose={()=>setWidgetDialog(false)} fullWidth maxWidth="sm"><DialogTitle>Configure widget</DialogTitle><DialogContent><Stack gap={2} mt={1}><TextField label="Title" required value={widgetForm.title} onChange={(e)=>setWidgetForm((w)=>({...w,title:e.target.value}))} /><TextField select label="Widget type" value={widgetForm.type} onChange={(e)=>setWidgetForm((w)=>({...w,type:e.target.value as DashboardWidgetType}))}>{['kpi','line','bar','pie','table','latest_evidence'].map((v)=><MenuItem key={v} value={v}>{v.replace('_',' ')}</MenuItem>)}</TextField><TextField select label="Event type" value={widgetForm.event_type||''} onChange={(e)=>{const entry=catalog.find((x)=>x.event_type===e.target.value);setWidgetForm((w)=>({...w,event_type:e.target.value,schema_version:entry?.schema_version||1}));}}><MenuItem value="">All Events</MenuItem>{catalog.map((entry)=><MenuItem key={`${entry.event_type}-${entry.schema_version}`} value={entry.event_type}>{entry.event_type} (v{entry.schema_version})</MenuItem>)}</TextField>{widgetForm.type!=='table'&&widgetForm.type!=='latest_evidence'&&<><TextField select label="Measure" value={widgetForm.measure} onChange={(e)=>setWidgetForm((w)=>({...w,measure:e.target.value as DashboardWidget['measure']}))}>{['count','sum','avg','min','max','distinct_count'].map((v)=><MenuItem key={v} value={v}>{v}</MenuItem>)}</TextField>{widgetForm.measure!=='count'&&<TextField select label="Measure field" value={widgetForm.measure_field||''} onChange={(e)=>setWidgetForm((w)=>({...w,measure_field:e.target.value}))}>{eventFields.map((f)=><MenuItem key={f.name} value={`payload.${f.name}`}>{f.name} ({f.type})</MenuItem>)}</TextField>}<TextField select label="Group / time bucket" value={widgetForm.time_bucket?`time:${widgetForm.time_bucket}`:widgetForm.dimension||''} onChange={(e)=>{const value=e.target.value;setWidgetForm((w)=>({...w,time_bucket:value.startsWith('time:')?value.slice(5) as DashboardWidget['time_bucket']:undefined,dimension:value.startsWith('time:')?undefined:value}))}}><MenuItem value="">No grouping</MenuItem>{['hour','day','week','month'].map((v)=><MenuItem key={v} value={`time:${v}`}>Time: {v}</MenuItem>)}<MenuItem value="camera_key">Camera</MenuItem><MenuItem value="edge_key">Edge</MenuItem>{eventFields.map((f)=><MenuItem key={f.name} value={`payload.${f.name}`}>{f.name}</MenuItem>)}</TextField></>}<Typography variant="subtitle2">Optional condition</Typography><Stack direction="row" gap={1}><TextField select label="Field" value={widgetForm.filters?.[0]?.field||''} onChange={(e)=>setWidgetForm((w)=>({...w,filters:e.target.value?[{field:e.target.value,operator:w.filters?.[0]?.operator||'eq',value:w.filters?.[0]?.value||''}]:[]}))} sx={{flex:1}}><MenuItem value="">None</MenuItem><MenuItem value="camera_key">Camera</MenuItem><MenuItem value="edge_key">Edge</MenuItem>{eventFields.map((f)=><MenuItem key={f.name} value={`payload.${f.name}`}>{f.name}</MenuItem>)}</TextField>{widgetForm.filters?.[0]&&<><TextField select label="Operator" value={widgetForm.filters[0].operator} onChange={(e)=>setWidgetForm((w)=>({...w,filters:[{...w.filters![0],operator:e.target.value as 'eq'|'ne'|'contains'}]}))}><MenuItem value="eq">equals</MenuItem><MenuItem value="ne">not equal</MenuItem><MenuItem value="contains">contains</MenuItem></TextField><TextField label="Value" value={String(widgetForm.filters[0].value||'')} onChange={(e)=>setWidgetForm((w)=>({...w,filters:[{...w.filters![0],value:e.target.value}]}))} /></>}</Stack><TextField select label="Width" value={widgetForm.width} onChange={(e)=>setWidgetForm((w)=>({...w,width:Number(e.target.value) as DashboardWidget['width']}))}>{[3,4,6,8,12].map((v)=><MenuItem key={v} value={v}>{v}/12 columns</MenuItem>)}</TextField></Stack></DialogContent><DialogActions><Button onClick={()=>setWidgetDialog(false)}>Cancel</Button><Button variant="contained" onClick={saveWidget}>Apply</Button></DialogActions></Dialog>
    {dialog}
  </Box>;
}
