import {
  ABILITY_CATEGORIES,
  ABILITY_CATEGORY_LABELS,
  type AbilityCategory,
  type BeatIndex,
} from "@rune-wars/shared";

interface BeatTimelineProps {
  editingBeat: BeatIndex;
  resolving: boolean;
  resolvingBeat?: BeatIndex | null;
  activeCategory: AbilityCategory | null;
  /** Categories already finished in the current beat during playback. */
  completedCategories: AbilityCategory[];
}

export function BeatTimeline({
  editingBeat,
  resolving,
  resolvingBeat = null,
  activeCategory,
  completedCategories,
}: BeatTimelineProps) {
  const title = resolving
    ? `Beat ${resolvingBeat ?? editingBeat}`
    : `Beat ${editingBeat}`;
  return (
    <aside className="beat-timeline pixel-ui" aria-label="Ability timeline">
      <p className="beat-timeline-title">{title}</p>
      <ol>
        {ABILITY_CATEGORIES.map((category, index) => {
          const done = completedCategories.includes(category);
          const active = activeCategory === category;
          return (
            <li
              key={category}
              className={`beat-timeline-step${active ? " is-active" : ""}${done ? " is-done" : ""}`}
            >
              <span className="beat-timeline-node" aria-hidden="true">
                <img
                  className="pixel-art"
                  src={done ? "/ui/tile_0053.png" : active ? "/ui/tile_0054.png" : "/ui/tile_0052.png"}
                  alt=""
                />
                <em>{index + 1}</em>
              </span>
              <span className="beat-timeline-label">{ABILITY_CATEGORY_LABELS[category]}</span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
