import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/feedback_dialog.dart';
import 'package:mindmine/shared/services/browser/browser_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../helpers/mocks.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/tester_localizations.dart';

const _issueUrl = 'https://github.com/owner/repo/issues/new?title=a';

class _DialogOpener extends StatelessWidget {
  const _DialogOpener();

  @override
  Widget build(BuildContext context) {
    return TextButton(
      onPressed: () => showDialog<void>(
        context: context,
        builder: (_) => const FeedbackDialog(agentName: 'andy'),
      ),
      child: const Text('open'),
    );
  }
}

extension on WidgetTester {
  Future<void> pumpOpenDialog(
    WindowConfigData variant, {
    required bool isOpened,
  }) async {
    await pumpApp(
      const _DialogOpener(),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          FakeMindServerService(
            responses: const IMapConst({
              'feedback-issue': {'url': _issueUrl},
            }),
          ),
        ),
        browserOpenerProvider.overrideWithValue((_) async => isOpened),
      ],
    );
    await tap(find.text('open'));
    await pumpAndSettle();
  }
}

void main() {
  group('FeedbackDialog', () {
    testAdaptiveWidgets('renders the warning of the data it sends', (
      tester,
      variant,
    ) async {
      await tester.pumpApp(
        const FeedbackDialog(agentName: 'andy'),
        windowConfig: variant,
      );
      await tester.pumpAndSettle();

      await tester.expectGolden<FeedbackDialog>(variant);
    });

    testAdaptiveWidgets('closes when the issue opens', (tester, variant) async {
      await tester.pumpOpenDialog(variant, isOpened: true);

      await tester.tap(find.text(tester.l10n.feedbackOpen));
      await tester.pumpAndSettle();

      expect(find.byType(FeedbackDialog), findsNothing);
    });

    testAdaptiveWidgets('stays open and tells when the issue does not open', (
      tester,
      variant,
    ) async {
      await tester.pumpOpenDialog(variant, isOpened: false);

      await tester.tap(find.text(tester.l10n.feedbackOpen));
      await tester.pumpAndSettle();

      expect(find.byType(FeedbackDialog), findsOneWidget);
      await tester.expectGolden<FeedbackDialog>(variant, suffix: 'refused');
    });
  });
}
