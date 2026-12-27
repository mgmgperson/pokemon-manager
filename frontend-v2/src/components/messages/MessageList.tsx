import React from 'react';
import {
    Box,
    List,
    ListItemButton,
    ListItemText,
    Typography,
    CircularProgress,
    Divider,
} from '@mui/material';
import { Message } from '../../types/message';
import { formatHistoryDate } from '../../utils/formatHistoryDate';

interface MessageListProps {
    messages: Message[] | undefined;
    isLoading: boolean;
    error: Error | null;
    onSelectMessage: (message: Message) => void;
    selectedMessageId?: number;
}

const MessageList: React.FC<MessageListProps> = ({ messages, isLoading, error, onSelectMessage, selectedMessageId }) => {
    if (isLoading) {
        return (
            <Box className="flex justify-center items-center h-full p-4">
                <CircularProgress />
            </Box>
        );
    }

    if (error) {
        return (
            <Box className="flex justify-center items-center h-full p-4">
                <Typography color="error">Error loading messages.</Typography>
            </Box>
        );
    }

    return (
        <List className="h-full overflow-y-auto">
            {messages?.map((message) => (
                <React.Fragment key={message.id}>
                    <ListItemButton
                        selected={message.id === selectedMessageId}
                        onClick={() => onSelectMessage(message)}
                        className={`
                            ${!message.is_read ? 'bg-opacity-10 bg-blue-500' : ''}
                            hover:!bg-opacity-20 hover:!bg-blue-500
                            flex items-center
                        `}
                    >
                        {!message.is_read && (
                            <div className="w-2 h-2 rounded-full bg-blue-500 mr-3 flex-shrink-0" />
                        )}
                        <ListItemText
                            primary={
                                <Typography
                                    className={`${!message.is_read ? '!font-bold' : ''} text-white`}
                                >
                                    {message.subject}
                                </Typography>
                            }
                            secondary={
                                <Typography
                                    variant="body2"
                                    className="text-gray-400"
                                    component="div"
                                >
                                    {message.sender || 'System'} • {formatHistoryDate(message.sent_at)}
                                </Typography>
                            }
                        />
                    </ListItemButton>
                    <Divider className="!bg-gray-700" />
                </React.Fragment>
            ))}
        </List>
    );
};

export default MessageList;