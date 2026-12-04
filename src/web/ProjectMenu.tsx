import type { ProjectInfo } from "../shared/schema.ts"
import { Icon } from "./Icon.tsx"
import { Popover, type Anchor } from "./Popover.tsx"

/** Pinned first, archived left out, then by name. */
export const pickable = (projects: ReadonlyArray<ProjectInfo>): ReadonlyArray<ProjectInfo> =>
  projects
    .filter((p) => p.archivedAt === undefined)
    .toSorted((a, b) => Number(b.pinnedAt !== undefined) - Number(a.pinnedAt !== undefined) || a.name.localeCompare(b.name, "cs"))

interface Props {
  readonly anchor: Anchor
  readonly title: string
  readonly projects: ReadonlyArray<ProjectInfo>
  /** The project that is chosen now; "" is no project. Absent when nothing is chosen yet. */
  readonly current?: string
  readonly onPick: (projectId: string | undefined) => void
  readonly onAdd: () => void
  readonly onClose: () => void
}

/** Where a thread works: a project, none, or a new one. */
export function ProjectMenu({ anchor, title, projects, current, onPick, onAdd, onClose }: Props) {
  return (
    <Popover anchor={anchor} onClose={onClose} label={title}>
      <div className="ph">{title}</div>
      {pickable(projects).map((project) => (
        <button
          key={project.id}
          type="button"
          className="mi"
          role="menuitemradio"
          aria-pressed={current === project.id}
          title={project.path}
          onClick={() => {
            onClose()
            onPick(project.id)
          }}
        >
          <Icon name="folder" size="s" />
          {project.name}
          {project.missing && <span className="when" title="Adresář nenalezen"><Icon name="warn" size="s" /></span>}
          {!project.missing && project.pinnedAt !== undefined && <span className="when"><Icon name="pin" size="s" /></span>}
        </button>
      ))}
      <hr />
      <button
        type="button"
        className="mi"
        role="menuitemradio"
        aria-pressed={current === ""}
        onClick={() => {
          onClose()
          onPick(undefined)
        }}
      >
        Bez projektu
        <span className="kb">Ctrl Alt N</span>
      </button>
      <button
        type="button"
        className="mi"
        onClick={() => {
          onClose()
          onAdd()
        }}
      >
        <Icon name="plus" size="s" />
        Přidat projekt…
      </button>
    </Popover>
  )
}
