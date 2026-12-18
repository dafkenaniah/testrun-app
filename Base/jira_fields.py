"""Fields required to export and review Jira confirmation work."""

REQUIRED_CONFIRMATION_FIELDS = {
    "customfield_11113": "Builds Verified",
    "customfield_10608": "Times in Confirmation",
}


def confirmation_field_mappings(mappings):
    result = dict(mappings)
    for field_id, label in REQUIRED_CONFIRMATION_FIELDS.items():
        # Avoid duplicate CSV headers shadowing the real required field.
        for other_id, other_label in list(result.items()):
            if other_id != field_id and str(other_label).strip().casefold() == label.casefold():
                result[other_id] = f"{other_label} ({other_id})"
        result[field_id] = label
    return result


def jira_field_text(value):
    if value is None:
        return ""
    if isinstance(value, dict):
        for key in ("value", "name", "displayName"):
            if value.get(key) is not None and value[key] != "":
                return jira_field_text(value[key])
        return ""
    if isinstance(value, list):
        return ", ".join(text for item in value if (text := jira_field_text(item)))
    return str(value)
