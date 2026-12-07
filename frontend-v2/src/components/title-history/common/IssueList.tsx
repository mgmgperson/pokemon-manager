import { useEffect, useRef, type ReactNode } from 'react';
import { Box, Button } from '@mui/material';

export interface ListedIssue {
  label: string;
  onSelect: () => void;
}

interface Props {
  ariaLabel: string;
  heading: ReactNode;
  issues: readonly ListedIssue[];
  /** When set, the issues are collapsed under this summary. */
  collapsedSummary?: string;
}

/** Review issues as buttons that jump to the field; takes focus when it appears. */
export default function IssueList({
  ariaLabel,
  heading,
  issues,
  collapsedSummary,
}: Readonly<Props>): React.JSX.Element | null {
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (issues.length) region.current?.focus();
  }, [issues]);
  if (!issues.length) return null;
  const buttons = issues.map((issue, index) => (
    <Box key={index}>
      <Button
        color="error"
        sx={{ textAlign: 'left', justifyContent: 'flex-start', textTransform: 'none' }}
        onClick={issue.onSelect}
      >
        {issue.label}
      </Button>
    </Box>
  ));
  return (
    <Box ref={region} tabIndex={-1} role="alert" aria-label={ariaLabel}>
      {heading}
      {collapsedSummary ? (
        <details>
          <summary>{collapsedSummary}</summary>
          {buttons}
        </details>
      ) : (
        buttons
      )}
    </Box>
  );
}
