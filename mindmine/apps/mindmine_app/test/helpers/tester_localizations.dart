import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/l10n/l10n.dart';

extension TesterLocalizations on WidgetTester {
  AppLocalizations get l10n =>
      AppLocalizations.of(element(find.byType(Scaffold).first));
}
