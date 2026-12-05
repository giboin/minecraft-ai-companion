import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';

import '../../helpers/pump_app.dart';

void main() {
  group('App', () {
    testAdaptiveWidgets('renders AgentsScreen at launch', (
      tester,
      variant,
    ) async {
      await tester.pumpWholeApp(windowConfig: variant);
      await tester.pumpAndSettle();
      expect(find.byType(AgentsScreen), findsOneWidget);
    });
  });
}
