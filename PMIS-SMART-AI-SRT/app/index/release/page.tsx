'use client';

import React, { useMemo, useState } from 'react';
import ProtectedRoute from '../../../components/ProtectedRoute';
import {
  useMediaQuery,
  useTheme,
  Typography,
  Box,
  Tooltip,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  Chip,
  Stack,
} from '@mui/material';
import {
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';

interface DayCell {
  date: Date;
  count: number;
}

function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function buildMockWeeks(seed: number): DayCell[][] {
  const rand = seededRandom(seed);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - 370);
  start.setDate(start.getDate() - start.getDay());

  const days: DayCell[] = [];
  const cursor = new Date(start);
  while (cursor <= today) {
    const daysAgo = Math.round((today.getTime() - cursor.getTime()) / 86400000);
    const recentBoost = daysAgo < 35 ? 0.45 : 0;
    const r = rand();
    let count = 0;
    if (r + recentBoost > 0.82) count = 4;
    else if (r + recentBoost > 0.68) count = 3;
    else if (r + recentBoost > 0.5) count = 2;
    else if (r + recentBoost > 0.3) count = 1;
    days.push({ date: new Date(cursor), count });
    cursor.setDate(cursor.getDate() + 1);
  }

  const weeks: DayCell[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

const WEEKDAY_LABELS = ['', 'Mon', '', 'Wed', '', 'Fri', ''];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface MonthlyDowntime {
  month: string;
  minutes: number;
}

function buildMockDowntime(seed: number): MonthlyDowntime[] {
  const rand = seededRandom(seed);
  const today = new Date();
  const out: MonthlyDowntime[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push({ month: MONTH_NAMES[d.getMonth()], minutes: Math.round(rand() * 180) });
  }
  return out;
}

interface MonthlyAlarm {
  month: string;
  critical: number;
  warning: number;
  info: number;
}

function buildMockAlarms(seed: number): MonthlyAlarm[] {
  const rand = seededRandom(seed);
  const today = new Date();
  const out: MonthlyAlarm[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push({
      month: MONTH_NAMES[d.getMonth()],
      critical: Math.round(rand() * 8),
      warning: Math.round(rand() * 25),
      info: Math.round(rand() * 60),
    });
  }
  return out;
}

// ----------------------------------------------------
// NEW: Mock data for AI Alarm Detail Table (shop-floor issue log)
// ----------------------------------------------------
type Severity = 'Critical' | 'Warning' | 'Info';

interface AlarmDetailRecord {
  id: number;
  datetime: Date;
  line: string;
  station: string;
  aiModel: string;
  severity: Severity;
  detail: string;
  status: 'Resolved' | 'In Progress' | 'Open';
}

const LINES = ['Line A', 'Line B', 'Line C', 'Line D', 'Line E'];
const STATIONS = [
  'Extruder Station',
  'Curing Press',
  'Tire Building Machine',
  'Bead Wrapping',
  'Green Tire Inspection',
  'Barcode Scan Point',
  'Weighing Station',
  'Final Visual Inspection',
];
const AI_MODELS = [
  'AI Tire Defect Detection',
  'AI Piece Counting',
  'AI Barcode Verification',
  'AI Machine Anomaly Detection',
  'AI Restricted Area Intrusion Detection',
  'AI Tire Dimension Inspection',
];
const DETAILS_BY_SEVERITY: Record<Severity, string[]> = {
  Critical: [
    'Consecutive tire defects exceeded the standard threshold',
    'AI camera lost connection to server',
    'Worker detected entering hazardous area without PPE',
    'Model accuracy dropped below minimum threshold',
  ],
  Warning: [
    'Model confidence score lower than usual',
    'Delay detected in image processing',
    'Piece count mismatch against MES data',
    'Insufficient lighting in detection area',
  ],
  Info: [
    'AI model version updated successfully',
    'Camera calibration completed on schedule',
    'System restarted per maintenance schedule',
    'Historical data logged for audit',
  ],
};

function buildMockAlarmDetails(seed: number, count: number): AlarmDetailRecord[] {
  const rand = seededRandom(seed);
  const now = new Date();
  const records: AlarmDetailRecord[] = [];

  for (let i = 0; i < count; i++) {
    const daysAgo = Math.floor(rand() * 90);
    const dt = new Date(now);
    dt.setDate(dt.getDate() - daysAgo);
    dt.setHours(Math.floor(rand() * 24), Math.floor(rand() * 60), 0, 0);

    const sevRoll = rand();
    const severity: Severity = sevRoll > 0.85 ? 'Critical' : sevRoll > 0.55 ? 'Warning' : 'Info';
    const detailPool = DETAILS_BY_SEVERITY[severity];

    records.push({
      id: i + 1,
      datetime: dt,
      line: LINES[Math.floor(rand() * LINES.length)],
      station: STATIONS[Math.floor(rand() * STATIONS.length)],
      aiModel: AI_MODELS[Math.floor(rand() * AI_MODELS.length)],
      severity,
      detail: detailPool[Math.floor(rand() * detailPool.length)],
      status: rand() > 0.6 ? 'Resolved' : rand() > 0.3 ? 'In Progress' : 'Open',
    });
  }

  return records.sort((a, b) => b.datetime.getTime() - a.datetime.getTime());
}

function severityChipColor(sev: Severity): { bg: string; color: string } {
  switch (sev) {
    case 'Critical':
      return { bg: '#fef2f2', color: '#ef4444' };
    case 'Warning':
      return { bg: '#fffbeb', color: '#d97706' };
    case 'Info':
    default:
      return { bg: '#eff6ff', color: '#3b82f6' };
  }
}

function statusChipColor(status: AlarmDetailRecord['status']): { bg: string; color: string } {
  switch (status) {
    case 'Resolved':
      return { bg: '#f0fdf4', color: '#16a34a' };
    case 'In Progress':
      return { bg: '#fffbeb', color: '#d97706' };
    case 'Open':
    default:
      return { bg: '#fef2f2', color: '#ef4444' };
  }
}

function AlarmDetailTable() {
  const theme = useTheme();
  const allRecords = useMemo(() => buildMockAlarmDetails(20260721, 47), []);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  const paginated = useMemo(
    () => allRecords.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage),
    [allRecords, page, rowsPerPage]
  );

  const handleChangePage = (_: unknown, newPage: number) => setPage(newPage);
  const handleChangeRowsPerPage = (e: React.ChangeEvent<HTMLInputElement>) => {
    setRowsPerPage(parseInt(e.target.value, 10));
    setPage(0);
  };

  return (
    <Box>
      <TableContainer sx={{ maxHeight: 480 }}>
        <Table stickyHeader size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>#</TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Date / Time</TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Production Line</TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Station (Shop Floor)</TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>AI Model</TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Severity</TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Detail</TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: '0.78rem' }}>Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {paginated.map((row) => {
              const sevColor = severityChipColor(row.severity);
              const statColor = statusChipColor(row.status);
              return (
                <TableRow key={row.id} hover>
                  <TableCell sx={{ fontSize: '0.78rem' }}>{row.id}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                    {row.datetime.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' })}
                    {' '}
                    {row.datetime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.78rem' }}>{row.line}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem' }}>{row.station}</TableCell>
                  <TableCell sx={{ fontSize: '0.78rem' }}>{row.aiModel}</TableCell>
                  <TableCell>
                    <Chip
                      label={row.severity}
                      size="small"
                      sx={{
                        bgcolor: sevColor.bg,
                        color: sevColor.color,
                        fontWeight: 700,
                        fontSize: '0.68rem',
                        height: 22,
                      }}
                    />
                  </TableCell>
                  <TableCell sx={{ fontSize: '0.78rem', maxWidth: 260 }}>{row.detail}</TableCell>
                  <TableCell>
                    <Chip
                      label={row.status}
                      size="small"
                      sx={{
                        bgcolor: statColor.bg,
                        color: statColor.color,
                        fontWeight: 700,
                        fontSize: '0.68rem',
                        height: 22,
                      }}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      <TablePagination
        component="div"
        count={allRecords.length}
        page={page}
        onPageChange={handleChangePage}
        rowsPerPage={rowsPerPage}
        onRowsPerPageChange={handleChangeRowsPerPage}
        rowsPerPageOptions={[5, 10, 25, 50]}
        labelRowsPerPage="Rows per page:"
        labelDisplayedRows={({ from, to, count }) => `${from}-${to} of ${count}`}
        sx={{
          borderTop: `1px solid ${theme.palette.divider}`,
          '.MuiTablePagination-toolbar': { minHeight: 48 },
        }}
      />
    </Box>
  );
}

function AlarmChart() {
  const theme = useTheme();
  const data = useMemo(() => buildMockAlarms(99820260721), []);
  const gridColor = theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';

  const totals = useMemo(() => {
    return data.reduce(
      (acc, d) => {
        acc.critical += d.critical;
        acc.warning += d.warning;
        acc.info += d.info;
        acc.total += d.critical + d.warning + d.info;
        return acc;
      },
      { critical: 0, warning: 0, info: 0, total: 0 }
    );
  }, [data]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
      <Box>
        {/* Alarm KPI Badges */}
        <Box display="flex" gap={1} mb={2}>
          <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: theme.palette.mode === 'dark' ? '#321c1c' : '#fef2f2', flex: 1, textAlign: 'center' }}>
            <Typography variant="caption" color="error.main" fontWeight={700} sx={{ fontSize: '0.65rem' }}>CRITICAL</Typography>
            <Typography variant="h6" fontWeight={800} color="error.main" sx={{ fontSize: '1.1rem', lineHeight: 1 }}>{totals.critical}</Typography>
          </Box>
          <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: theme.palette.mode === 'dark' ? '#332a15' : '#fffbebe6', flex: 1, textAlign: 'center' }}>
            <Typography variant="caption" sx={{ color: '#d97706', fontSize: '0.65rem' }} fontWeight={700}>WARNING</Typography>
            <Typography variant="h6" fontWeight={800} sx={{ color: '#d97706', fontSize: '1.1rem', lineHeight: 1 }}>{totals.warning}</Typography>
          </Box>
          <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: theme.palette.mode === 'dark' ? '#17253b' : '#eff6ff', flex: 1, textAlign: 'center' }}>
            <Typography variant="caption" color="primary.main" fontWeight={700} sx={{ fontSize: '0.65rem' }}>INFO</Typography>
            <Typography variant="h6" fontWeight={800} color="primary.main" sx={{ fontSize: '1.1rem', lineHeight: 1 }}>{totals.info}</Typography>
          </Box>
        </Box>

        {/* Stacked Bar Chart */}
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={data} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
            <XAxis dataKey="month" tick={{ fontSize: 10, fill: theme.palette.text.secondary }} axisLine={{ stroke: gridColor }} tickLine={false} />
            <YAxis tick={{ fontSize: 10, fill: theme.palette.text.secondary }} axisLine={false} tickLine={false} width={30} />
            <RechartsTooltip
              contentStyle={{
                borderRadius: 8,
                border: `1px solid ${theme.palette.divider}`,
                backgroundColor: theme.palette.background.paper,
                fontSize: '0.8rem',
              }}
            />
            <Legend wrapperStyle={{ fontSize: '0.7rem', paddingTop: '8px' }} iconType="circle" />
            <Bar dataKey="critical" name="Critical" stackId="a" fill="#ef4444" />
            <Bar dataKey="warning" name="Warning" stackId="a" fill="#f59e0b" />
            <Bar dataKey="info" name="Info" stackId="a" fill="#3b82f6" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </Box>

      <Typography sx={{ fontSize: '0.8rem', color: 'text.secondary', mt: 1 }}>
        {totals.total.toLocaleString()} total trigger events in the last 12 months
      </Typography>
    </Box>
  );
}

// ----------------------------------------------------
// UPDATED: DowntimeChart Component (Line / Area Chart)
// ----------------------------------------------------
function DowntimeChart() {
  const theme = useTheme();
  const data = useMemo(() => buildMockDowntime(88420260721), []);
  const gridColor = theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';
  const totalMinutes = useMemo(() => data.reduce((s, d) => s + d.minutes, 0), [data]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
      <ResponsiveContainer width="100%" height={270}>
        <AreaChart data={data} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
          <defs>
            <linearGradient id="downtimeGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#ef4444" stopOpacity={0.4} />
              <stop offset="95%" stopColor="#ef4444" stopOpacity={0.0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 10, fill: theme.palette.text.secondary }} axisLine={{ stroke: gridColor }} tickLine={false} />
          <YAxis
            tick={{ fontSize: 10, fill: theme.palette.text.secondary }}
            axisLine={false}
            tickLine={false}
            width={30}
            label={{ value: 'min', angle: -90, position: 'insideLeft', fontSize: 10, fill: theme.palette.text.secondary }}
          />
          <RechartsTooltip
            formatter={(value: number) => [`${value} min`, 'Downtime']}
            contentStyle={{
              borderRadius: 8,
              border: `1px solid ${theme.palette.divider}`,
              backgroundColor: theme.palette.background.paper,
              fontSize: '0.8rem',
            }}
          />
          <Area
            type="monotone"
            dataKey="minutes"
            stroke="#ef4444"
            strokeWidth={2}
            fillOpacity={1}
            fill="url(#downtimeGradient)"
            dot={{ r: 3, fill: '#ef4444' }}
            activeDot={{ r: 5 }}
          />
        </AreaChart>
      </ResponsiveContainer>

      <Typography sx={{ fontSize: '0.8rem', color: 'text.secondary', mt: 1 }}>
        {totalMinutes.toLocaleString()} min total downtime in the last 12 months
      </Typography>
    </Box>
  );
}

interface DeployHeatmapProps {
  seed: number;
  unitLabel: string;
}

function DeployHeatmap({ seed, unitLabel }: DeployHeatmapProps) {
  const theme = useTheme();
  const weeks = useMemo(() => buildMockWeeks(seed), [seed]);
  const totalChecks = useMemo(
    () => weeks.reduce((sum, w) => sum + w.reduce((s, d) => s + d.count * 7 + (d.count > 0 ? 3 : 0), 0), 0),
    [weeks]
  );

  const levelColors = theme.palette.mode === 'dark'
    ? ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353']
    : ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'];

  let lastLabeledMonth = -1;
  const monthLabels = weeks.map((week) => {
    const firstOfMonth = week.find((d) => d.date.getDate() <= 7);
    if (firstOfMonth && firstOfMonth.date.getMonth() !== lastLabeledMonth) {
      lastLabeledMonth = firstOfMonth.date.getMonth();
      return MONTH_NAMES[firstOfMonth.date.getMonth()];
    }
    return '';
  });

  const cellSize = 11;
  const cellGap = 3;

  return (
    <Box>
      <Box sx={{ overflowX: 'auto', pb: 1 }}>
        <Box sx={{ display: 'inline-flex', gap: `${cellGap}px` }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: `${cellGap}px`, mr: 0.5, mt: `${cellSize + cellGap + 4}px` }}>
            {WEEKDAY_LABELS.map((label, i) => (
              <Typography
                key={i}
                sx={{ fontSize: '0.65rem', color: 'text.secondary', height: `${cellSize}px`, lineHeight: `${cellSize}px` }}
              >
                {label}
              </Typography>
            ))}
          </Box>

          {weeks.map((week, wi) => (
            <Box key={wi} sx={{ display: 'flex', flexDirection: 'column', gap: `${cellGap}px` }}>
              <Typography
                sx={{ fontSize: '0.68rem', color: 'text.secondary', height: '16px', whiteSpace: 'nowrap' }}
              >
                {monthLabels[wi]}
              </Typography>
              {Array.from({ length: 7 }).map((_, di) => {
                const day = week[di];
                if (!day) return <Box key={di} sx={{ width: cellSize, height: cellSize }} />;
                return (
                  <Tooltip
                    key={di}
                    title={`${day.count > 0 ? `${day.count * 7 + 3} ${unitLabel}` : `No ${unitLabel}`} on ${day.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`}
                    arrow
                  >
                    <Box
                      sx={{
                        width: cellSize,
                        height: cellSize,
                        borderRadius: '2px',
                        bgcolor: levelColors[day.count],
                        cursor: 'default',
                        transition: 'transform 0.1s',
                        '&:hover': { transform: 'scale(1.3)' },
                      }}
                    />
                  </Tooltip>
                );
              })}
            </Box>
          ))}
        </Box>
      </Box>

      <Box display="flex" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mt={1.5}>
        <Typography sx={{ fontSize: '0.85rem', color: 'text.secondary' }}>
          {totalChecks.toLocaleString()} {unitLabel} in the last 12 months
        </Typography>
        <Box display="flex" alignItems="center" gap={0.5}>
          <Typography sx={{ fontSize: '0.7rem', color: 'text.secondary' }}>Less</Typography>
          {levelColors.map((c, i) => (
            <Box key={i} sx={{ width: cellSize, height: cellSize, borderRadius: '2px', bgcolor: c }} />
          ))}
          <Typography sx={{ fontSize: '0.7rem', color: 'text.secondary' }}>More</Typography>
        </Box>
      </Box>
    </Box>
  );
}

const Release: React.FC = () => {
  const theme = useTheme();
  const isSmallMobile = useMediaQuery(theme.breakpoints.down('sm'));

  return (
    <ProtectedRoute>
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={2.5} flexWrap="wrap" gap={1}>
        <Box>
          <Typography
            variant={'h5'}
            fontWeight={800}
            sx={{ fontSize: { xs: '1.15rem', sm: '1.4rem' }, lineHeight: 1.2, letterSpacing: '0.01em' }}
          >
            Release alarm system
          </Typography>
        </Box>
      </Box>
      {/* 2-Column Row for Charts */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
        }}
      >
        {/* Left: Alarm System (Stacked Bar) */}
        <Box
          sx={{
            border: '1px solid',
            borderColor: theme.palette.divider,
            p: { xs: 2, sm: 3 },
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Typography fontWeight={700} sx={{ fontSize: '0.95rem', mb: 1.5 }}>
            Alarm System Triggers
          </Typography>
          <AlarmChart />
        </Box>

        {/* Right: Downtime (Line/Area Chart) */}
        <Box
          sx={{
            border: '1px solid',
            borderColor: theme.palette.divider,
            p: { xs: 2, sm: 3 },
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Typography fontWeight={700} sx={{ fontSize: '0.95rem', mb: 1.5 }}>
            Downtime
          </Typography>
          <DowntimeChart />
        </Box>
      </Box>
      <Box display="flex" flexDirection="column" gap={2.5}>
        {/* Deploy Heatmap */}
        {[
          { title: 'Deploy', unitLabel: 'deploys', seed: 51102026 },
        ].map((section) => (
          <Box
            key={section.title}
            sx={{
              border: '1px solid',
              borderColor: theme.palette.divider,
              p: { xs: 2, sm: 3 },
            }}
          >
            <Typography fontWeight={700} sx={{ fontSize: '0.95rem', mb: 1.5 }}>
              {section.title}
            </Typography>
            <DeployHeatmap seed={section.seed} unitLabel={section.unitLabel} />
          </Box>
        ))}
      </Box>
      {/* NEW: Alarm Detail Table - AI shop-floor issue log */}
      <Box
        sx={{
          border: '1px solid',
          borderColor: theme.palette.divider,
          p: { xs: 2, sm: 3 },
          mb: 2.5,
        }}
      >
        <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} mb={1.5}>
          <Box>
            <Typography fontWeight={700} sx={{ fontSize: '0.95rem' }}>
              AI Alarm Detail Log
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.78rem' }}>
              List of issues detected by AI at each station across production lines
            </Typography>
          </Box>
        </Stack>
        <AlarmDetailTable />
      </Box>


    </ProtectedRoute>
  );
};

export default Release;