// SPEC-0007: `import.meta.env.FLAVOR` é injetado por `define` em wxt.config.ts (`flavorFromEnv`).
// Arquivo global (sem import/export): funde com o `ImportMetaEnv` do Vite e o gerado em `.wxt/`.
interface ImportMetaEnv {
  readonly FLAVOR: 'public' | 'local';
}
