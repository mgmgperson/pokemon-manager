import React from 'react';
import { Link } from 'react-router-dom';
import { AppBar, Toolbar, Typography, Button, IconButton, Box, TextField, InputAdornment } from '@mui/material';
import { Menu as MenuIcon, CalendarToday as CalendarIcon, Search as SearchIcon } from '@mui/icons-material';
import ContinueButton from './calendar/ContinueButton';

const Navbar: React.FC = () => {
  return (
    <AppBar position="fixed">
      <Toolbar>
        <IconButton
          edge="start"
          color="inherit"
          aria-label="menu"
          sx={{ mr: 2 }}
        >
          <MenuIcon />
        </IconButton>
        <Link to="/" style={{ textDecoration: 'none', color: 'inherit' }}>
          <Typography variant="h6" component="div" sx={{ mr: 2 }}>
            Pokemon Manager
          </Typography>
        </Link>
        <Box sx={{ flexGrow: 1, mr: 2 }}>
          <TextField
            size="small"
            placeholder="Search..."
            variant="outlined"
            fullWidth
            slotProps={{
              htmlInput: {
                className: 'rounded',
              },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon className="text-white" />
                  </InputAdornment>
                ),
              }
            }}
          />
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Button
            component={Link}
            to="/calendar"
            variant="contained"
            color="secondary"
            startIcon={<CalendarIcon />}
          >
            Calendar
          </Button>
          <ContinueButton />
        </Box>
      </Toolbar>
    </AppBar>
  );
};

export default Navbar;