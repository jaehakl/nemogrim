from ..schemas import Beat, Character, ContextChange, StoryContext

CONTROL_FIELDS = {
    "id",
    "pinned",
    "pinned_fields",
    "visual_anchor_pinned",
    "style_anchor_pinned",
    "is_temporary",
}


def merge_context(
    parent: StoryContext, proposal: StoryContext, beats: list[Beat]
) -> tuple[StoryContext, list[ContextChange]]:
    """Apply sparse, ID-based updates. Only the editor can remove items or change pins."""
    context = parent.model_copy(deep=True)
    changes = []

    def record(section, target_id, field, before, after, label):
        changes.append(
            ContextChange(
                section=section,
                target_id=target_id,
                field=field,
                before=before,
                after=after,
                label=label,
            )
        )

    def fields(section, current, patch, skip=()):
        blocked = CONTROL_FIELDS.union(skip)
        if isinstance(current, Character):
            blocked.update(current.pinned_fields)
            if current.visual_anchor_pinned:
                blocked.add("visual_anchor")
        if section == "world" and context.world.style_anchor_pinned:
            blocked.add("style_anchor")
        for key, value in patch.model_dump(exclude_unset=True).items():
            if key in blocked or value == getattr(current, key):
                continue
            label = getattr(current, "name", "") or getattr(current, "label", "") or key
            record(section, getattr(current, "id", None), key, getattr(current, key), value, label)
            setattr(current, key, value)

    def upsert(section, field, items, incoming):
        existing = {item.id: item for item in items}
        for patch in incoming:
            old = existing.get(patch.id)
            if old is not None:
                if not getattr(old, "pinned", False):
                    fields(section, old, patch)
                continue
            item = patch.model_copy(deep=True)
            if isinstance(item, Character):
                item.is_temporary = True
                item.pinned_fields = []
                item.visual_anchor_pinned = True
            else:
                item.pinned = False
            items.append(item)
            existing[item.id] = item
            label = (
                getattr(item, "name", "")
                or getattr(item, "text", "")
                or getattr(item, "label", "")
                or field
            )
            record(section, item.id, field, None, item.model_dump(), label)

    fields("world", context.world, proposal.world, {"rules"})
    upsert("world", "rules", context.world.rules, proposal.world.rules)
    upsert("characters", "characters", context.characters, proposal.characters)
    upsert("relationships", "relationships", context.relationships, proposal.relationships)
    fields("current_scene", context.current_scene, proposal.current_scene)
    fields("memory", context.memory, proposal.memory, {"facts"})
    upsert("memory", "facts", context.memory.facts, proposal.memory.facts)

    for beat in beats:
        if beat.kind != "dialogue":
            continue
        speaker = next((c for c in context.characters if c.id == beat.speaker_id), None)
        if not speaker and beat.speaker_name:
            speaker = next((c for c in context.characters if c.name == beat.speaker_name), None)
        if not speaker:
            speaker = Character(name=beat.speaker_name or beat.speaker_id)
            if beat.speaker_id:
                speaker.id = beat.speaker_id
            upsert("characters", "characters", context.characters, [speaker])
        beat.speaker_id = speaker.id
        beat.speaker_name = speaker.name or beat.speaker_name or speaker.id
    return context, changes
