import 'package:mindmine/modules/agents/domain/models/agent_settings.dart';
import 'package:mindmine/modules/agents/infra/adapters/profile_adapter.dart';
import 'package:mindmine/modules/agents/infra/adapters/setting_spec_adapter.dart';

const _noPersona = '';

AgentSettings adaptAgentSettings(Object? response) {
  final settings = switch (response) {
    {'settings': final Map<String, dynamic> values} => values,
    _ => const <String, dynamic>{},
  };

  return AgentSettings(
    values: settings,
    persona: switch (settings[profileSettingKey]) {
      {personaKey: final String persona} => persona,
      _ => _noPersona,
    },
  );
}
