import { Box, Button } from '@mui/material';
import type { RoutePoint } from './routePoints';

interface Props {
  regionName: string;
  points: readonly RoutePoint[];
  /** Draws every leg dashed: nothing is dated yet. */
  plannedOnly?: boolean;
  selected: number | null;
  onSelect: (ordinal: number) => void;
  onImageError: () => void;
}

/** A region map with the tour's numbered stops joined in playing order. */
export default function RouteMap({
  regionName,
  points,
  plannedOnly = false,
  selected,
  onSelect,
  onImageError,
}: Readonly<Props>): React.JSX.Element {
  return (
    <Box
      role="region"
      aria-label={`${regionName} tour route map`}
      sx={{ position: 'relative', width: '100%', maxWidth: 1000 }}
    >
      <Box
        component="img"
        src={`/regions/${regionName.toLowerCase()}.png`}
        alt={`${regionName} map with numbered tour stops`}
        onError={onImageError}
        sx={{ display: 'block', width: '100%' }}
      />
      <Box
        component="svg"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        sx={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          color: 'primary.main',
        }}
      >
        {points.slice(1).map((value, index) => {
          const previous = points[index];
          if (!value.point || !previous.point) return null;
          return (
            <line
              key={value.stop.ordinal}
              x1={previous.point.x}
              y1={previous.point.y}
              x2={value.point.x}
              y2={value.point.y}
              stroke="currentColor"
              strokeWidth="3"
              vectorEffect="non-scaling-stroke"
              strokeDasharray={!plannedOnly && value.stop.scheduled_on ? 'none' : '6 5'}
            />
          );
        })}
      </Box>
      {points.map(
        ({ stop, point }) =>
          point && (
            <Button
              key={stop.ordinal}
              variant={selected === stop.ordinal ? 'contained' : 'outlined'}
              size="small"
              aria-label={`Stop ${stop.ordinal}: ${stop.venue_name}`}
              aria-pressed={selected === stop.ordinal}
              onClick={() => onSelect(stop.ordinal)}
              sx={{
                position: 'absolute',
                left: `${point.x}%`,
                top: `${point.y}%`,
                transform: 'translate(-50%,-50%)',
                minWidth: 28,
                p: 0.25,
                bgcolor: selected === stop.ordinal ? 'primary.main' : 'background.paper',
                borderRadius: 5,
              }}
            >
              {stop.ordinal}
            </Button>
          ),
      )}
    </Box>
  );
}
