import { Button } from '@mui/material';

interface Props {
  label: string;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}

/** A button that opens a file picker; choosing the same file again still fires. */
export default function FileButton({
  label,
  accept,
  disabled = false,
  onFile,
}: Readonly<Props>): React.JSX.Element {
  return (
    <Button component="label" disabled={disabled}>
      {label}
      <input
        type="file"
        hidden
        accept={accept}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onFile(file);
        }}
      />
    </Button>
  );
}
