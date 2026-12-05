import 'dart:async';

import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/route_opener.dart';

import '../../../helpers/pump_app.dart';

const _label = 'open';

void main() {
  testAdaptiveWidgets('RouteOpener opens one route for two fast taps', (
    tester,
    variant,
  ) async {
    final routeClosure = Completer<void>();
    var openCount = 0;
    await tester.pumpApp(
      RouteOpener(
        openRoute: (_) {
          openCount++;

          return routeClosure.future;
        },
        builder: (_, open) =>
            TextButton(onPressed: open, child: const Text(_label)),
      ),
      windowConfig: variant,
    );

    await tester.tap(find.text(_label));
    await tester.tap(find.text(_label));
    expect(openCount, equals(1));

    routeClosure.complete();
    await tester.pump();
    await tester.tap(find.text(_label));

    expect(openCount, equals(2));
  });
}
