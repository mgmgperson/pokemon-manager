import { useRef, useState } from 'react';
import { Alert, Box, Button, Slider, Stack, Typography } from '@mui/material';
import type { MapPoint } from '../../cities/management/cityManagementData';
import type { AuthoringContext, EditableLocationDraft } from './locationAuthoringData';

interface Props {
  context: AuthoringContext;
  drafts: EditableLocationDraft[];
  selectedKey: string | null;
  drawing: boolean;
  disabled: boolean;
  onSelect: (key: string) => void;
  onChange: (polygon: MapPoint[]) => void;
  onFinish: () => void;
}
const points = (polygon: MapPoint[]): string => polygon.map(point => `${point.x * 100},${(1 - point.y) * 100}`).join(' ');

export default function LocationPolygonEditor({ context, drafts, selectedKey, drawing, disabled, onSelect, onChange, onFinish }: Props): React.JSX.Element {
  const svg = useRef<SVGSVGElement>(null), dragging = useRef<number | null>(null), suppressClick = useRef(false);
  const [zoom, setZoom] = useState(1), [loaded, setLoaded] = useState(false), [mapError, setMapError] = useState(false);
  const selected = drafts.find(draft => draft.key === selectedKey), polygon = selected?.polygon ?? [];
  function mapPoint(event: { clientX: number; clientY: number }): MapPoint | null {
    const box = svg.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return null;
    return { x: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      y: Math.max(0, Math.min(1, 1 - (event.clientY - box.top) / box.height)) };
  }
  return <Stack spacing={1}>
    <Typography variant="body2">{drawing ? 'Click to add vertices. Click the first vertex or Finish polygon to close it.'
      : 'Select an orange draft to edit it. Drag blue vertices; Delete/Backspace on a focused vertex removes it.'}</Typography>
    <Stack direction="row" spacing={2} alignItems="center">
      <Typography variant="caption">Zoom</Typography>
      <Slider aria-label="Map zoom" min={1} max={3} step={0.25} value={zoom} onChange={(_, value) => setZoom(value as number)} sx={{ maxWidth: 180 }} />
      <Button disabled={disabled || !polygon.length} onClick={() => onChange(polygon.slice(0, -1))}>Undo last point</Button>
      {drawing && <Button variant="contained" disabled={disabled || polygon.length < 3} onClick={onFinish}>Finish polygon</Button>}
    </Stack>
    {mapError && <Alert severity="error">Region image could not be loaded. Drawing is disabled.</Alert>}
    <Box sx={{ overflow: 'auto', maxHeight: '75vh', border: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ position: 'relative', width: `${zoom * 100}%` }}>
        <img src={`/regions/${context.region.name.toLowerCase()}.png`} alt={`${context.region.name} authoring map`}
          onLoad={() => { setLoaded(true); setMapError(false); }} onError={() => { setLoaded(false); setMapError(true); }}
          style={{ width: '100%', display: 'block' }} draggable={false} />
        <svg ref={svg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Location polygon drawing surface"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: drawing ? 'crosshair' : 'default' }}
          onClick={event => {
            if (suppressClick.current) { suppressClick.current = false; return; }
            if (!loaded || disabled || !drawing || !selected || polygon.length >= 500) return;
            const point = mapPoint(event); if (point) onChange([...polygon, point]);
          }}
          onPointerMove={event => {
            if (dragging.current === null || disabled) return;
            const point = mapPoint(event); if (point) onChange(polygon.map((vertex, index) => index === dragging.current ? point : vertex));
          }}
          onPointerUp={() => { if (dragging.current !== null) { dragging.current = null; suppressClick.current = true; } }}
          onPointerCancel={() => { dragging.current = null; suppressClick.current = false; }}>
          {context.locations.filter(location => location.polygon).map(location => <polygon key={location.id} points={points(location.polygon!)}
            fill="#ef4444" fillOpacity={0.15} stroke="#ef4444" strokeWidth={0.15} fillRule="evenodd" pointerEvents="none"><title>{location.name} (saved)</title></polygon>)}
          {drafts.map(draft => drawing && draft.key === selectedKey
            ? <polyline key={draft.key} points={points(draft.polygon)} fill="none" stroke="#38bdf8" strokeWidth={0.25} pointerEvents="none" />
            : <polygon key={draft.key} points={points(draft.polygon)} fill={draft.key === selectedKey ? '#38bdf8' : '#fb923c'} fillOpacity={0.22}
              stroke={draft.key === selectedKey ? '#38bdf8' : '#fb923c'} strokeWidth={0.2}
              onClick={event => { if (!drawing && !disabled) { event.stopPropagation(); onSelect(draft.key); } }}><title>{draft.name || 'Unnamed draft'}</title></polygon>)}
          {context.cities.map(city => city.x_coordinate === null || city.y_coordinate === null ? null
            : <circle key={city.id} cx={city.x_coordinate * 100} cy={(1 - city.y_coordinate) * 100} r={0.25} fill="#f8fafc" stroke="#111827" strokeWidth={0.1} pointerEvents="none"><title>{city.name}</title></circle>)}
          {polygon.map((point, index) => <circle key={index} cx={point.x * 100} cy={(1 - point.y) * 100} r={0.45}
            fill="#38bdf8" stroke="white" strokeWidth={0.1} tabIndex={0} role="button" aria-label={`Vertex ${index + 1}`}
            style={{ cursor: disabled ? 'default' : 'grab' }}
            onPointerDown={event => {
              event.stopPropagation(); if (disabled || !loaded) return;
              if (drawing && index === 0 && polygon.length >= 3) { onFinish(); suppressClick.current = true; return; }
              dragging.current = index; event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onClick={event => { event.stopPropagation(); suppressClick.current = false; }}
            onKeyDown={event => { if (!disabled && ['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); onChange(polygon.filter((_, vertex) => vertex !== index)); } }} />)}
        </svg>
      </Box>
    </Box>
    <Typography variant="caption" color="text.secondary">Red: saved boundaries · Orange: drafts · Blue: selected draft · White: existing cities. Population weights are not polygon areas.</Typography>
  </Stack>;
}
