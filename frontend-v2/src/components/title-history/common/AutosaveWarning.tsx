import { Alert, Button } from '@mui/material';
import type { BrowserAutosave } from './useBrowserAutosave';

interface Props {
  autosave: BrowserAutosave;
  disabled?: boolean;
  confirmMessage: string;
  label: string;
}

/** Explains why browser autosave paused and lets the author resume it deliberately. */
export default function AutosaveWarning({
  autosave,
  disabled = false,
  confirmMessage,
  label,
}: Readonly<Props>): React.JSX.Element | null {
  if (!autosave.cacheError) return null;
  return (
    <Alert
      severity="warning"
      action={
        <Button
          disabled={disabled}
          onClick={() => {
            if (window.confirm(confirmMessage)) autosave.resumeAutosave();
          }}
        >
          {label}
        </Button>
      }
    >
      {autosave.cacheError}
    </Alert>
  );
}
