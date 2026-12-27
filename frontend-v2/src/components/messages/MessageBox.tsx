import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { Box, Paper, Typography } from '@mui/material';
import MessageList from './MessageList';
import MessageDetail from './MessageDetail';
import { Message } from '../../types/message';
import { API_BASE } from '../../utils/api';

const fetchMessages = async (): Promise<Message[]> => {
    const { data } = await axios.get(`${API_BASE}/messages`);
    return data.data;
};

const MessageBox: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const { data: messages, isLoading, error } = useQuery({ queryKey: ['messages'], queryFn: fetchMessages });
    const selectedMessage = messages?.find(({ id }) => String(id) === searchParams.get('message'));

    return (
        <Box className="p-6 h-[calc(100vh-76px)]">
            <Typography variant="h4" className="text-white mb-6">
                Messages
            </Typography>

            <br></br>
            
            <Box className="flex gap-6 h-[calc(100%-4rem)]">
                <Paper className="h-full overflow-hidden w-1/3">
                    <MessageList
                        messages={messages}
                        isLoading={isLoading}
                        error={error}
                        onSelectMessage={({ id }) => setSearchParams({ message: String(id) }, { replace: true })}
                        selectedMessageId={selectedMessage?.id}
                    />
                </Paper>
                
                <Box className="h-full w-2/3">
                    {selectedMessage ? (
                        <MessageDetail message={selectedMessage} />
                    ) : (
                        <Paper className="h-full flex items-center justify-center">
                            <Typography className="text-gray-500">
                                Select a message to read
                            </Typography>
                        </Paper>
                    )}
                </Box>
            </Box>
        </Box>
    );
};

export default MessageBox;
