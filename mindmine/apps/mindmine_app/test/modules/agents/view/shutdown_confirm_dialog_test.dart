import 'package:adaptive_test/adaptive_test.dart';
import 'package:mindmine/modules/agents/view/shutdown_confirm_dialog.dart';

import '../../../helpers/pump_app.dart';

void main() {
  testAdaptiveWidgets('ShutdownConfirmDialog renders its question', (
    tester,
    variant,
  ) async {
    await tester.pumpApp(const ShutdownConfirmDialog(), windowConfig: variant);

    await tester.expectGolden<ShutdownConfirmDialog>(variant);
  });
}
