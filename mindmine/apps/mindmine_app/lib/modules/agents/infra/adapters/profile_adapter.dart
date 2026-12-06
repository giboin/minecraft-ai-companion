import 'dart:convert';

import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';

const _nameKey = 'name';
const personaKey = 'persona';
const _defaultKey = 'default';
const noPersona = '';

String adaptDefaultPersona(String specText) => switch (jsonDecode(specText)) {
  {profileSettingKey: {_defaultKey: {personaKey: final String persona}}} =>
    persona,
  _ => noPersona,
};

Map<String, dynamic> buildNewProfile({
  required String name,
  required String persona,
}) => {_nameKey: name, personaKey: ?_personaOrNull(persona)};

Map<String, dynamic> buildChangedProfile(
  AgentSettings savedSettings, {
  required String persona,
}) {
  final savedProfile = switch (savedSettings.values[profileSettingKey]) {
    final Map<String, dynamic> profile => profile,
    _ => const <String, dynamic>{},
  };

  return {
    for (final entry in savedProfile.entries)
      if (entry.key != personaKey) entry.key: entry.value,
    personaKey: ?_personaOrNull(persona),
  };
}

String? _personaOrNull(String persona) {
  final trimmed = persona.trim();

  return trimmed.isEmpty ? null : trimmed;
}
