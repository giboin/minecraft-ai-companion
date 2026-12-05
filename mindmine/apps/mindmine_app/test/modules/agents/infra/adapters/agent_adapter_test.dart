import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_adapter.dart';

import '../../../../helpers/agent_fixtures.dart';

void main() {
  group('adaptAgents', () {
    test('reads the presence of each agent', () {
      expect(
        adaptAgents(agentsStatusJson),
        equals(
          const IListConst([
            Agent(name: 'andy', presence: .inGame),
            Agent(name: 'bob', presence: .joining),
            Agent(name: 'carl', presence: .offline),
          ]),
        ),
      );
    });

    test('gives no agent for a value that is not a list', () {
      expect(adaptAgents(null), isEmpty);
    });
  });
}
