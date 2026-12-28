import React, { useEffect } from 'react';
import axios from 'axios';
import { Box, Paper, Typography, Divider } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { Message } from '../../types/message';
import { API_BASE } from '../../utils/api';
import { formatHistoryDate } from '../../utils/formatHistoryDate';

interface MessageDetailProps {
    message: Message;
}

const MessageDetail: React.FC<MessageDetailProps> = ({ message }) => {
    const queryClient = useQueryClient();

    useEffect(() => {
        if (!message.is_read) {
            axios.patch(`${API_BASE}/messages/${message.id}/read`)
                .then(() => {
                    queryClient.invalidateQueries({ queryKey: ['messages'] });
                });
        }
    }, [message, queryClient]);

    return (
        <Paper className="p-6 h-full overflow-y-auto">
            <Box className="mb-6">
                <Typography variant="h5" className="text-white mb-2">
                    {message.subject}
                </Typography>
                <Typography variant="subtitle1" className="text-gray-400">
                    From: {message.sender || 'System'}
                </Typography>
                <Typography variant="subtitle2" className="text-gray-500">
                    {formatHistoryDate(message.sent_at)}
                </Typography>
            </Box>
            
            <Divider className="my-4 !bg-gray-700" />
            
            <Box>
                <Typography className="text-white whitespace-pre-wrap">
                    {message.body}
                </Typography>
            </Box>
        </Paper>
    );
};

export default MessageDetail;