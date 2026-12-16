import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';

IList<Agent> adaptAgents(Object? json) {
  return json is List
      ? json.whereType<Map<String, dynamic>>().map(_adaptAgent).toIList()
      : const IList.empty();
}

Agent _adaptAgent(Map<String, dynamic> json) {
  return Agent(
    name: '${json['name']}',
    presence: switch ((json['in_game'], json['socket_connected'])) {
      (true, _) => .inGame,
      (_, true) => .joining,
      _ => .offline,
    },
    isNameUsedInGame: json['offline_reason'] == 'name_taken',
  );
}
