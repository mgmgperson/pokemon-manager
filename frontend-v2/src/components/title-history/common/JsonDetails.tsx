import { Box } from '@mui/material';

interface Props {
  summary: string;
  text: string;
  maxHeight?: number;
}

/** A collapsed, scrollable block of preformatted text such as exact JSON. */
export default function JsonDetails({
  summary,
  text,
  maxHeight = 420,
}: Readonly<Props>): React.JSX.Element {
  return (
    <details>
      <summary>{summary}</summary>
      <Box
        component="pre"
        sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight, overflow: 'auto' }}
      >
        {text}
      </Box>
    </details>
  );
}
