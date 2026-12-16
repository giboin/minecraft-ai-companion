import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_detail_header.dart';
import 'package:mindmine/modules/agents/view/agent_detail/agent_name_editor.dart';

import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

void main() {
  group('AgentDetailHeader', () {
    testAdaptiveWidgets('does not connect a bot whose name is in the game', (
      tester,
      variant,
    ) async {
      await tester.pumpApp(
        AgentDetailHeader(
          agent: const .new(
            name: 'andy',
            presence: .offline,
            isNameUsedInGame: true,
          ),
          onRenamed: (_) {},
          renameRequests: RenameRequests(),
        ),
        windowConfig: variant,
      );

      final connectButton = tester.widget<OutlinedButton>(
        find.ancestor(
          of: find.text(tester.l10n.connect),
          matching: find.byType(OutlinedButton),
        ),
      );
      expect(connectButton.onPressed, isNull);
    });
  });
}
