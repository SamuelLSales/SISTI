import { MessageCircle, Search } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Person } from './api'
import { ProfileAvatar } from './ProfileSettings'

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR')
}

export default function PeopleSearch({ directory, userId }: { directory: Person[]; userId: number }) {
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [highlightedId, setHighlightedId] = useState<number | null>(null)
  const terms = normalize(query.trim()).split(/\s+/)
  const results = directory.filter(person => person.id !== userId && terms.every(term => normalize(person.name).includes(term)))
  const currentIndex = results.findIndex(person => person.id === highlightedId)
  const activeOption = open && currentIndex >= 0 ? `${listId}-${results[currentIndex].id}` : undefined

  useEffect(() => {
    if (activeOption) document.getElementById(activeOption)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeOption])

  function choose(person: Person) {
    setOpen(false)
    setQuery('')
    setHighlightedId(null)
    input.current?.blur()
    window.location.hash = `#chat/${person.id}`
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && open) {
      setOpen(false)
      setHighlightedId(null)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      if (!results.length) return
      const next = event.key === 'ArrowDown' ? (currentIndex + 1) % results.length : (currentIndex <= 0 ? results.length - 1 : currentIndex - 1)
      setHighlightedId(results[next].id)
    } else if (event.key === 'Enter' && open && results.length) {
      event.preventDefault()
      choose(results[Math.max(0, currentIndex)])
    }
  }

  return <div className="people-search" role="search" aria-label="Diretório da empresa">
    <div className="people-search-field">
      <Search size={17} aria-hidden="true" />
      <input
        ref={input}
        role="combobox"
        aria-label="Pesquisar colaboradores"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeOption}
        autoComplete="off"
        placeholder="Pesquisar colaboradores"
        value={query}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setHighlightedId(null) }}
        onChange={event => { setQuery(event.target.value); setHighlightedId(null); setOpen(true) }}
        onKeyDown={handleKey}
      />
    </div>
    <div className="people-search-results" hidden={!open}>
      <ul id={listId} role="listbox" aria-label="Colaboradores">
        {results.map(person => <li key={person.id} id={`${listId}-${person.id}`} role="option" aria-selected={person.id === highlightedId} className="people-search-option" onMouseDown={event => event.preventDefault()} onClick={() => choose(person)}>
          <ProfileAvatar user={person}><span className="presence-dot" data-online={Boolean(person.online)} /></ProfileAvatar>
          <span className="min-w-0 wrap-anywhere">{person.name}<small className="block text-muted">{person.online ? 'Online' : 'Offline'}</small></span>
          <MessageCircle size={17} className="people-search-action" aria-hidden="true" />
        </li>)}
      </ul>
      {!results.length && <p className="people-search-empty" role="status">{directory.length ? 'Nenhum colaborador encontrado.' : 'Carregando colaboradores…'}</p>}
    </div>
  </div>
}
