import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';

IMap<String, AgentState> adaptAgentStates(Object? json) {
  return json is Map<String, dynamic>
      ? IMap.fromEntries(
          json.entries
              .where((entry) => _isState(entry.value))
              .map((entry) => MapEntry(entry.key, _adaptState(entry.value))),
        )
      : const IMap.empty();
}

bool _isState(Object? json) =>
    json is Map<String, dynamic> && !json.containsKey('error');

AgentState _adaptState(Object? json) {
  final state = _asMap(json);
  final gameplay = _asMap(state['gameplay']);

  return AgentState(
    health: _asInt(gameplay['health']),
    maxHealth: _asInt(gameplay['healthMax']),
    hunger: _asInt(gameplay['hunger']),
    maxHunger: _asInt(gameplay['hungerMax']),
    position: _adaptPosition(gameplay['position']),
    biome: _asText(gameplay['biome']),
    gameMode: _asText(gameplay['gamemode']),
    activity: _adaptActivity(state['action']),
    inventory: _adaptInventory(state['inventory']),
  );
}

AgentPosition? _adaptPosition(Object? json) {
  return switch (json) {
    {
      'x': final num xCoordinate,
      'y': final num yCoordinate,
      'z': final num zCoordinate,
    } =>
      AgentPosition(
        xCoordinate: xCoordinate,
        yCoordinate: yCoordinate,
        zCoordinate: zCoordinate,
      ),
    _ => null,
  };
}

AgentActivity? _adaptActivity(Object? json) {
  return json is Map<String, dynamic>
      ? AgentActivity(
          label: _asText(json['current']),
          kind: switch (json['kind']) {
            'idle' => .idle,
            'acting' => .acting,
            _ => .other,
          },
        )
      : null;
}

AgentInventory? _adaptInventory(Object? json) {
  if (json is! Map<String, dynamic>) return null;
  final equipment = _asMap(json['equipment']);

  return AgentInventory(
    itemCounts: IMap.fromEntries(
      _asMap(json['counts']).entries
          .map((entry) => MapEntry(entry.key, _asInt(entry.value) ?? 0)),
    ),
    usedSlots: _asInt(json['stacksUsed']) ?? 0,
    totalSlots: _asInt(json['totalSlots']) ?? 0,
    storageSlots: _asInt(json['storageSlots']),
    equipment: AgentEquipment(
      helmet: _asText(equipment['helmet']),
      chestplate: _asText(equipment['chestplate']),
      leggings: _asText(equipment['leggings']),
      boots: _asText(equipment['boots']),
      mainHand: _asText(equipment['mainHand']),
      offHand: _asText(equipment['offHand']),
    ),
  );
}

Map<String, dynamic> _asMap(Object? json) =>
    json is Map<String, dynamic> ? json : const {};

int? _asInt(Object? json) => json is num ? json.round() : null;

String? _asText(Object? json) => json is String ? json : null;
