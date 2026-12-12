import { AppRoutes } from './routes/AppRoutes.jsx';
import { AuthSessionInitializer } from './features/auth/AuthSessionInitializer.jsx';

export default function App() {
  return <><AuthSessionInitializer /><AppRoutes /></>;
}
