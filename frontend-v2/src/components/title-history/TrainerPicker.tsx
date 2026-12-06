import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Autocomplete, TextField } from '@mui/material';
import { fetchTitleTrainerOptions, titleError, type TrainerChoice } from './titleHistoryData';

interface Props {
  value: TrainerChoice | null;
  onChange: (trainer: TrainerChoice | null) => void;
  label: string;
  initialSearch?: string;
  error?: string;
  disabled?: boolean;
}

export default function TrainerPicker({
  value,
  onChange,
  label,
  initialSearch,
  error,
  disabled,
}: Props): React.JSX.Element {
  const [search, setSearch] = useState(initialSearch ?? value?.name ?? '');
  const [debounced, setDebounced] = useState(search);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const trainers = useQuery({
    queryKey: ['trainer-options', 'title-history', debounced, value?.id],
    queryFn: () => fetchTitleTrainerOptions(debounced, value?.id ?? null),
    retry: false,
  });
  const selected = trainers.data?.find((trainer) => trainer.id === value?.id) ?? value;
  const options =
    !selected || trainers.data?.some((trainer) => trainer.id === selected.id)
      ? (trainers.data ?? [])
      : [selected, ...(trainers.data ?? [])];
  return (
    <Autocomplete
      options={options}
      value={selected}
      disabled={disabled}
      loading={trainers.isFetching}
      filterOptions={(options) => options}
      getOptionLabel={(trainer) => `${trainer.name} (#${trainer.id})`}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onInputChange={(_, text, reason) => {
        if (reason === 'input' || reason === 'clear') setSearch(text);
      }}
      onChange={(_, trainer) => onChange(trainer)}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          error={!!error || !!trainers.error}
          helperText={
            error ??
            (trainers.error
              ? titleError(trainers.error)
              : value
                ? 'Active and inactive trainers; verify the id for duplicate names.'
                : `Search an existing trainer${initialSearch ? `; source: ${initialSearch}` : ''}.`)
          }
        />
      )}
    />
  );
}
