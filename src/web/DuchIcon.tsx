// The ghost drawn by the user; its SMIL timeline is one 11 s loop.
import source from "../../dusik_animace.svg?raw"

const dataUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`

const calm = dataUrl(source)
/** The same loop played twice as fast, for thinking. */
const thinking = dataUrl(source.replaceAll('dur="11s"', 'dur="5.5s"'))

export function DuchIcon({ fast, size, label }: { readonly fast: boolean; readonly size: number; readonly label?: string }) {
  return <img className="duch" src={fast ? thinking : calm} height={size} width={size} alt={label ?? ""} />
}
