import { useMemo } from 'react';
import { Autocomplete, Box, TextField, Typography } from '@mui/material';
import type { BatchChoice, BatchPerson } from './tourBatchData';

interface Option extends BatchPerson {
  reason: string | null;
  group: 'Current pick' | 'Suggested' | 'Valid trainers';
}

interface Props {
  value: BatchPerson | null;
  suggestions: BatchChoice[];
  valid: BatchChoice[];
  /** The row's holder, who cannot challenge for their own seat. */
  holder: BatchPerson | null;
  disabled: boolean;
  onChange: (challenger: BatchPerson | null, reason: string | null) => void;
}

/** MUI passes the option's key inside its props (typed any); React wants it separately. */
function splitKey(props: React.HTMLAttributes<HTMLLIElement> & { key: unknown }): {
  optionKey: string;
  rest: React.HTMLAttributes<HTMLLIElement>;
} {
  const { key, ...rest } = props;
  return { optionKey: String(key), rest };
}

/** The current pick and suggested challengers first, then every other valid trainer; typing narrows both. */
export default function BatchChallengerPicker({
  value,
  suggestions,
  valid,
  holder,
  disabled,
  onChange,
}: Readonly<Props>): React.JSX.Element {
  const options = useMemo<Option[]>(() => {
    const suggested = new Set(suggestions.map((choice) => choice.id));
    return [
      ...suggestions.map((choice): Option => ({ ...choice, group: 'Suggested' })),
      ...valid
        .filter((choice) => !suggested.has(choice.id))
        .map((choice): Option => ({ ...choice, group: 'Valid trainers' })),
    ].filter((option) => option.id !== holder?.id);
  }, [suggestions, valid, holder]);
  // Autocomplete resets the typed text whenever `value` is a new object, so keep it stable.
  const current = useMemo<Option | null>(
    () => (value ? { ...value, reason: null, group: 'Suggested' } : null),
    [value],
  );
  // The list opens scrolled to the current pick, so keep them first with the suggestions below.
  const listed = useMemo<Option[]>(() => {
    if (!value) return options;
    const match = options.find((option) => option.id === value.id);
    const pick: Option =
      match?.group === 'Suggested'
        ? match
        : { ...value, reason: match?.reason ?? null, group: 'Current pick' };
    return [pick, ...options.filter((option) => option.id !== value.id)];
  }, [value, options]);
  return (
    <Autocomplete
      size="small"
      options={listed}
      value={current}
      disabled={disabled}
      noOptionsText="No valid trainer by that name"
      groupBy={(option) => option.group}
      getOptionLabel={(option) => option.name}
      getOptionKey={(option) => option.id}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_, option) =>
        onChange(option ? { id: option.id, name: option.name } : null, option?.reason ?? null)
      }
      renderOption={(props, option) => {
        const { optionKey, rest } = splitKey(props);
        return (
          <Box component="li" key={optionKey} {...rest}>
            <Box>
              <Typography variant="body2">{option.name}</Typography>
              {option.reason && (
                <Typography variant="caption" color="text.secondary">
                  {option.reason}
                </Typography>
              )}
            </Box>
          </Box>
        );
      }}
      renderInput={(params) => <TextField {...params} placeholder="Type or pick a trainer" error={!value} />}
      slotProps={{ popper: { sx: { minWidth: 360 }, placement: 'bottom-start' } }}
      sx={{ minWidth: 240 }}
    />
  );
}
