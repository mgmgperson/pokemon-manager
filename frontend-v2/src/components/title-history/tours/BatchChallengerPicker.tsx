import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Autocomplete, Box, TextField, Typography } from '@mui/material';
import { fetchTitleTrainerOptions } from '../titleHistoryData';
import type { BatchChoice, BatchPerson } from './tourBatchData';

interface Option extends BatchPerson {
  reason: string | null;
  group: 'Suggested' | 'Any trainer';
}

interface Props {
  value: BatchPerson;
  suggestions: BatchChoice[];
  disabled: boolean;
  onChange: (challenger: BatchPerson, reason: string | null) => void;
}

const SEARCH_DELAY_MS = 300;
const MIN_SEARCH = 2;

/** Suggested challengers first, then any trainer found by name. */
/** MUI passes the option's key inside its props (typed any); React wants it separately. */
function splitKey(props: React.HTMLAttributes<HTMLLIElement> & { key: unknown }): {
  optionKey: string;
  rest: React.HTMLAttributes<HTMLLIElement>;
} {
  const { key, ...rest } = props;
  return { optionKey: String(key), rest };
}

export default function BatchChallengerPicker({
  value,
  suggestions,
  disabled,
  onChange,
}: Readonly<Props>): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search]);
  const found = useQuery({
    queryKey: ['trainer-options', 'tour-batch', debounced],
    queryFn: () => fetchTitleTrainerOptions(debounced, null),
    enabled: debounced.trim().length >= MIN_SEARCH,
    retry: false,
  });
  const suggested: Option[] = suggestions.map((choice) => ({ ...choice, group: 'Suggested' }));
  const others: Option[] = (found.data ?? [])
    .filter((trainer) => !suggestions.some((choice) => choice.id === trainer.id))
    .map((trainer) => ({ ...trainer, reason: null, group: 'Any trainer' }));
  const current: Option = { ...value, reason: null, group: 'Suggested' };
  const options = [...suggested, ...others];
  return (
    <Autocomplete
      size="small"
      options={options.some((option) => option.id === value.id) ? options : [current, ...options]}
      value={options.find((option) => option.id === value.id) ?? current}
      disabled={disabled}
      disableClearable
      loading={found.isFetching}
      groupBy={(option) => option.group}
      // Filter only on what was typed, not on the selected name the input shows.
      filterOptions={(list) => {
        const text = search.trim().toLowerCase();
        return list.filter((option) => option.group === 'Any trainer' || option.name.toLowerCase().includes(text));
      }}
      getOptionLabel={(option) => option.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onInputChange={(_, text, reason) => {
        if (reason === 'input') setSearch(text);
      }}
      onChange={(_, option) => {
        setSearch('');
        onChange({ id: option.id, name: option.name }, option.reason);
      }}
      onClose={() => setSearch('')}
      renderOption={(props, option) => {
        // MUI passes the option key inside props; React needs it passed separately.
        const { optionKey, rest } = splitKey(props);
        return (
          <Box component="li" key={optionKey} {...rest}>
            <Box>
              <Typography variant="body2">
                {option.name} <Typography component="span" variant="caption">#{option.id}</Typography>
              </Typography>
              {option.reason && (
                <Typography variant="caption" color="text.secondary">
                  {option.reason}
                </Typography>
              )}
            </Box>
          </Box>
        );
      }}
      renderInput={(params) => <TextField {...params} label="Challenger" />}
      sx={{ minWidth: 220 }}
    />
  );
}
