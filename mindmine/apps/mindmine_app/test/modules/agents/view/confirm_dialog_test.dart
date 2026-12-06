import 'package:adaptive_test/adaptive_test.dart';
import 'package:mindmine/modules/agents/view/confirm_dialog.dart';

import '../../../helpers/pump_app.dart';

void main() {
  testAdaptiveWidgets('ConfirmDialog renders its question', (
    tester,
    variant,
  ) async {
    await tester.pumpApp(
      const ConfirmDialog(
        title: 'Remove andy',
        message: 'andy stops and leaves the list.',
        confirmLabel: 'Remove',
      ),
      windowConfig: variant,
    );

    await tester.expectGolden<ConfirmDialog>(variant);
  });
}
