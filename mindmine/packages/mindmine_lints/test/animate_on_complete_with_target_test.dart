// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/animate_on_complete_with_target.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(AnimateOnCompleteWithTargetTest);

@reflectiveTest
class AnimateOnCompleteWithTargetTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => AnimateOnCompleteWithTarget();

  Future<void> test_reports_the_extension_with_target_and_on_complete() async {
    const code = '''
import 'package:flutter/widgets.dart';
import 'package:flutter_animate/flutter_animate.dart';

void openGift() {}

Widget gift(bool isRevealed) =>
    const Text('Gift').animate(target: 1, onComplete: openGift);
''';
    await assertDiagnostics(code, [lintAt(code, 'onComplete: openGift')]);
  }

  Future<void> test_reports_the_widget_with_target_and_on_complete() async {
    const code = '''
import 'package:flutter/widgets.dart';
import 'package:flutter_animate/flutter_animate.dart';

void openGift() {}

const gift = Animate(target: 1, onComplete: openGift, child: Text('Gift'));
''';
    await assertDiagnostics(code, [lintAt(code, 'onComplete: openGift')]);
  }

  Future<void> test_accepts_on_complete_without_target() async {
    await assertNoDiagnostics('''
import 'package:flutter/widgets.dart';
import 'package:flutter_animate/flutter_animate.dart';

void openGift() {}

const gift = Animate(onComplete: openGift, child: Text('Gift'));
''');
  }
}
