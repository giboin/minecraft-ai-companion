import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_state.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_state_adapter.dart';

import '../../../../helpers/agent_fixtures.dart';

void main() {
  group('adaptAgentStates', () {
    test('reads the state of an agent', () {
      expect(
        adaptAgentStates(agentStatesJson)['andy'],
        equals(
          AgentState(
            health: 18,
            maxHealth: 20,
            hunger: 20,
            maxHunger: 20,
            position: const AgentPosition(
              xCoordinate: 12.5,
              yCoordinate: 64,
              zCoordinate: -3.25,
            ),
            biome: 'plains',
            gameMode: 'survival',
            activity: const AgentActivity(label: 'mine sand', kind: .acting),
            inventory: AgentInventory(
              itemCounts: {'sand': 12, 'oak_log': 3}.lock,
              usedSlots: 2,
              totalSlots: 46,
              storageSlots: 36,
              equipment: const AgentEquipment(
                helmet: 'iron_helmet',
                chestplate: null,
                leggings: null,
                boots: null,
                mainHand: 'iron_shovel',
                offHand: null,
              ),
            ),
          ),
        ),
      );
    });

    test('skips a state that the server could not read', () {
      expect(
        adaptAgentStates(const <String, dynamic>{
          'andy': {'error': 'timeout'},
          'bob': null,
        }),
        isEmpty,
      );
    });

    test('keeps the missing values of a partial state empty', () {
      expect(
        adaptAgentStates(const <String, dynamic>{
          'andy': <String, dynamic>{},
        })['andy'],
        equals(
          const AgentState(
            health: null,
            maxHealth: null,
            hunger: null,
            maxHunger: null,
            position: null,
            biome: null,
            gameMode: null,
            activity: null,
            inventory: null,
          ),
        ),
      );
    });
  });
}
