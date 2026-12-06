import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/infra/adapters/feedback_issue_adapter.dart';

void main() {
  group('adaptFeedbackIssue', () {
    test('reads the address of the issue', () {
      expect(
        adaptFeedbackIssue({
          'url': 'https://github.com/owner/repo/issues/new?title=a%20b',
        }),
        equals(
          Uri.parse('https://github.com/owner/repo/issues/new?title=a%20b'),
        ),
      );
    });

    test('gives no address for an error or an unknown answer', () {
      expect(adaptFeedbackIssue({'error': 'Agent not found.'}), isNull);
      expect(adaptFeedbackIssue(null), isNull);
      expect(adaptFeedbackIssue({'url': 42}), isNull);
    });
  });
}
