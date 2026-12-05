import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

extension PumpTheme on WidgetTester {
  Future<void> pumpTheme(Widget widget, {WindowConfigData? windowConfig}) {
    return pumpWidget(
      AdaptiveWrapper(
        windowConfig: windowConfig ?? pixel9,
        tester: this,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: appTheme,
          home: Scaffold(body: widget),
        ),
      ),
    );
  }
}
