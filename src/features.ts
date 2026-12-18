// Feature flags para simplificar o sistema mantendo o código e o banco intactos.
// Para reativar Demandas ou Tarefas pessoais no futuro, basta alterar para `true`.
export const features = {
  demands: false,
  personalTasks: false,
} as const
