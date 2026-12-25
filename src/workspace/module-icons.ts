import { ChartNoAxesCombined, Clapperboard, Film, Library, Lightbulb, Link2, MessagesSquare, MonitorPlay, Send, Sparkles, SwatchBook, Users, type LucideIcon } from 'lucide-react'
import type { WorkspaceModuleId } from './modules'

/** One icon per module, looked up by id (shared by the module dock and the home page). */
export const MODULE_ICONS: Readonly<Record<WorkspaceModuleId, LucideIcon>> = {
  topics: Lightbulb,
  ideas: Clapperboard,
  library: Library,
  reader: Link2,
  screen: MonitorPlay,
  studio: Film,
  motion: Sparkles,
  styles: SwatchBook,
  analytics: ChartNoAxesCombined,
  crm: Users,
  talk: MessagesSquare,
  publish: Send,
}
