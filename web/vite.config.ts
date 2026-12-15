import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: {
          mermaid: ['mermaid'],
          katex: ['katex'],
          editor: ['@tiptap/core', '@tiptap/starter-kit', 'tiptap-markdown', 'lowlight']
        }
      }
    }
  }
});
