import { configureStore } from '@reduxjs/toolkit';
import authReducer from '../features/auth/authSlice.js';
import companiesReducer from '../features/companies/companiesSlice.js';
import contactsReducer from '../features/contacts/contactsSlice.js';
import leadsReducer from '../features/leads/leadsSlice.js';
import usersReducer from '../features/users/usersSlice.js';

export const store = configureStore({
  reducer: { auth: authReducer, companies: companiesReducer, contacts: contactsReducer, leads: leadsReducer, users: usersReducer },
  devTools: import.meta.env.DEV,
});
