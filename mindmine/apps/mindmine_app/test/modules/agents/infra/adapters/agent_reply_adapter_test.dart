import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/domain/models/agent_reply.dart';
import 'package:mindmine/modules/agents/infra/adapters/agent_reply_adapter.dart';

void main() {
  group('adaptAgentReply', () {
    test('reads an accepted request', () {
      expect(
        adaptAgentReply({'success': true, 'error': null}),
        equals(const AgentReply.accepted()),
      );
    });

    test('reads the name refusals', () {
      expect(
        adaptAgentReply({
          'success': false,
          'reason': 'name_taken',
          'error': 'taken',
        }),
        equals(
          const AgentReply.refused(refusalReason: 'taken', nameRefusal: .taken),
        ),
      );
      expect(
        adaptAgentReply({
          'success': false,
          'reason': 'name_invalid',
          'error': 'invalid',
        }).nameRefusal,
        equals(NameRefusal.invalid),
      );
    });

    test('keeps the text of another refusal', () {
      expect(
        adaptAgentReply({'success': false, 'error': 'Spawn failed'}),
        equals(const AgentReply.refused(refusalReason: 'Spawn failed')),
      );
    });

    test('gives a refusal with no reason for an unknown answer', () {
      expect(
        adaptAgentReply('ok'),
        equals(const AgentReply.refused(refusalReason: null)),
      );
    });
  });
}
