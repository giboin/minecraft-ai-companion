import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

void main() {
  group('AppTap', () {
    testWidgets('calls onTap when tapped', (tester) async {
      var tapCount = 0;
      await tester.pumpWidget(
        Directionality(
          textDirection: .ltr,
          child: AppTap(onTap: () => tapCount++, child: const Text('Tap me')),
        ),
      );

      await tester.tap(find.text('Tap me'));

      expect(tapCount, equals(1));
    });

    testWidgets('exposes an enabled button to accessibility', (tester) async {
      final handle = tester.ensureSemantics();
      await tester.pumpWidget(
        Directionality(
          textDirection: .ltr,
          child: AppTap(onTap: () {}, child: const Text('Tap me')),
        ),
      );

      expect(
        tester.getSemantics(find.byType(AppTap)),
        matchesSemantics(
          label: 'Tap me',
          isButton: true,
          hasEnabledState: true,
          isEnabled: true,
          hasTapAction: true,
          isFocusable: true,
          hasFocusAction: true,
        ),
      );
      handle.dispose();
    });

    testWidgets('calls onTap when activated with the keyboard', (tester) async {
      var tapCount = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: AppTap(onTap: () => tapCount++, child: const Text('Tap me')),
        ),
      );

      await tester.sendKeyEvent(.tab);
      await tester.pump();
      await tester.sendKeyEvent(.enter);

      expect(tapCount, equals(1));
    });

    testWidgets('exposes a disabled button when onTap is null', (tester) async {
      final handle = tester.ensureSemantics();
      await tester.pumpWidget(
        const Directionality(
          textDirection: .ltr,
          child: AppTap(onTap: null, child: Text('Tap me')),
        ),
      );

      expect(
        tester.getSemantics(find.byType(AppTap)),
        matchesSemantics(
          label: 'Tap me',
          isButton: true,
          hasEnabledState: true,
        ),
      );
      handle.dispose();
    });
  });
}
