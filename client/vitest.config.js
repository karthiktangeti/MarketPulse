import { mergeConfig, defineConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

const resolvedViteConfig = typeof viteConfig === 'function'
  ? viteConfig({ mode: 'test', command: 'serve' })
  : viteConfig;

export default mergeConfig(resolvedViteConfig, defineConfig({
  define: {
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify('http://api.test/api/v1'),
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    restoreMocks: true,
    clearMocks: true,
  },
}));
