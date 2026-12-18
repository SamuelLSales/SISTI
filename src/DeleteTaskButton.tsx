import { Trash2 } from 'lucide-react'
import { useId, useRef } from 'react'

export default function DeleteTaskButton({ kind, title, busy, onDelete }: {
  kind: 'personal' | 'demands'; title: string; busy: boolean; onDelete: () => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const label = kind === 'demands' ? 'Excluir demanda' : 'Excluir tarefa'

  return <>
    <button type="button" className="delete-task-button" disabled={busy} onClick={() => dialog.current?.showModal()}>
      <Trash2 size={16} aria-hidden="true" /> {label}
    </button>
    <dialog className="agenda-dialog delete-task-dialog" ref={dialog} aria-labelledby={headingId}
      onCancel={event => event.stopPropagation()}>
      <h2 className="text-lg font-semibold" id={headingId}>{label}?</h2>
      <p className="mt-2 font-medium wrap-anywhere">{title}</p>
      <p className="mt-3 text-sm text-muted">
        {kind === 'demands' && 'Os comentários, o histórico e os avisos vinculados também serão excluídos. '}
        Esta ação é permanente.
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="secondary-button" onClick={() => dialog.current?.close()}>Cancelar</button>
        <button type="button" className="primary-button confirm-delete" disabled={busy} onClick={() => {
          dialog.current?.close()
          void onDelete()
        }}>Confirmar exclusão</button>
      </div>
    </dialog>
  </>
}
