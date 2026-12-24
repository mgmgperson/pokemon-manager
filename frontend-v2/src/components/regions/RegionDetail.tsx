import React from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { skipToken, useQuery } from '@tanstack/react-query';
import { Box, Typography, Tabs, Tab, Paper, CircularProgress } from '@mui/material';
import { Region } from '../../types/region';
import axios from 'axios';
import RegionLeague from './RegionLeague';
import RegionMap from './RegionMap';
import RegionCities from './RegionCities';
import RegionLocations from './RegionLocations';
import RegionTitleRecord from '../title-record/RegionTitleRecord';
import ScopedTrainerDirectory from '../trainers/ScopedTrainerDirectory';
import RegionStadiums from '../stadiums/RegionStadiums';
import { positiveId } from '../stadiums/stadiumData';
import { API_BASE } from '../../utils/api';

const tabNames = ['cities', 'trainers', 'locations', 'league', 'map', 'stadiums'];

const fetchRegion = async (id: string): Promise<Region> => {
    const { data } = await axios.get(`${API_BASE}/regions/${id}`);
    return data.data;
};

const RegionDetail: React.FC = () => {
    const { id } = useParams<{ id: string }>();
    const [searchParams, setSearchParams] = useSearchParams();
    const activeTab = Math.max(0, tabNames.indexOf(searchParams.get('tab') ?? 'cities'));
    const regionId = positiveId(id ?? null);

    const { data: region, isLoading, error } = useQuery({
        queryKey: ['region', id],
        queryFn: id ? () => fetchRegion(id) : skipToken,
    });

    if (isLoading) {
        return (
            <Box className="flex justify-center items-center h-full">
                <CircularProgress />
            </Box>
        );
    }

    if (error) {
        return (
            <Box className="flex justify-center items-center h-full">
                <Typography color="error">Error loading region data.</Typography>
            </Box>
        );
    }

    const handleTabChange = (_: React.SyntheticEvent, newValue: number) => {
        const next = new URLSearchParams(searchParams);
        next.set('tab', tabNames[newValue]);
        setSearchParams(next);
    };

    return (
        <Box className="p-6">
            <Paper className="p-6 mb-6">
                <Typography variant="h4" className="mb-2 text-white">
                    {region?.name}
                </Typography>
                <Typography variant="subtitle1" className="text-gray-400">
                    Population: {region?.population.toLocaleString()}
                </Typography>
            </Paper>

            <Box sx={{ borderBottom: 1, borderColor: 'divider' }} className="mb-4">
                <Tabs 
                    value={activeTab} 
                    onChange={handleTabChange}
                    textColor="primary"
                    indicatorColor="primary"
                    className="text-white"
                    variant="scrollable"
                    scrollButtons="auto"
                >
                    <Tab label="Cities" className="text-white" />
                    <Tab label="Trainers" className="text-white" />
                    <Tab label="Locations" className="text-white" />
                    <Tab label="League" className="text-white" />
                    <Tab label="Map" className="text-white" />
                    <Tab label="Stadiums" className="text-white" />
                </Tabs>
            </Box>

            <Box className="mt-4">
                {activeTab === 0 && region && <RegionCities cities={region.cities} />}
                {activeTab === 1 && (
                    <ScopedTrainerDirectory
                        heading="Regional Trainers"
                        emptyMessage="No active trainers have this region recorded as their home region."
                        regionId={id}
                    />
                )}
                {activeTab === 2 && region && <RegionLocations locations={region.locations} />}
                {activeTab === 3 && region && (
                    <>
                        <RegionLeague
                            champion={region.champion}
                            eliteFour={region.eliteFour}
                            gymLeaders={region.gymLeaders}
                        />
                        {regionId !== undefined && <RegionTitleRecord regionId={regionId} />}
                    </>
                )}
                {activeTab === 4 && region && (
                    <RegionMap 
                        regionName={region.name} 
                        cities={region.cities} 
                        locations={region.locations} 
                    />
                )}
                {activeTab === 5 && regionId !== undefined && <RegionStadiums regionId={regionId} />}
            </Box>
        </Box>
    );
};

export default RegionDetail;
