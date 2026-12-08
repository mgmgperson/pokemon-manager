import { Alert, Button } from '@mui/material';

interface Props {
  disabled: boolean;
  /** Asked before `onAccept`; omit when the caller confirms after its own checks. */
  confirmMessage?: string;
  onAccept: () => void;
  children: React.ReactNode;
}

/** Warns that the save changed under a draft and lets the author adopt the new context explicitly. */
export default function StaleContextAlert({
  disabled,
  confirmMessage,
  onAccept,
  children,
}: Readonly<Props>): React.JSX.Element {
  return (
    <Alert
      severity="warning"
      action={
        <Button
          disabled={disabled}
          onClick={() => {
            if (confirmMessage === undefined || window.confirm(confirmMessage)) onAccept();
          }}
        >
          Use refreshed context
        </Button>
      }
    >
      {children}
    </Alert>
  );
}
