// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/no_widget_functions.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(NoWidgetFunctionsTest);

@reflectiveTest
class NoWidgetFunctionsTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => NoWidgetFunctions();

  Future<void> test_reports_a_private_method_that_returns_a_widget() async {
    const code = '''
import 'package:flutter/widgets.dart';

class Title extends StatelessWidget {
  const Title();

  Widget _text() => const Text('Title');

  @override
  Widget build(BuildContext context) => _text();
}
''';
    await assertDiagnostics(code, [lintAt(code, '_text()', '_text')]);
  }

  Future<void> test_reports_a_function_that_returns_a_widget_subtype() async {
    const code = '''
import 'package:flutter/widgets.dart';

Text title() => const Text('Title');
''';
    await assertDiagnostics(code, [lintAt(code, 'title')]);
  }

  Future<void> test_reports_a_local_function_with_an_inferred_type() async {
    const code = '''
import 'package:flutter/widgets.dart';

Widget page() {
  text() => const Text('Title');
  return text();
}
''';
    await assertDiagnostics(code, [
      lintAt(code, 'page'),
      lintAt(code, '  text()', 'text'),
    ]);
  }

  Future<void> test_accepts_build_and_inherited_widget_lookups() async {
    await assertNoDiagnostics('''
import 'package:flutter/widgets.dart';

class Scope extends InheritedWidget {
  const Scope();

  static Scope? maybeOf(BuildContext context) => null;

  static Scope of(BuildContext context) => const Scope();
}

class Title extends StatelessWidget {
  const Title();

  @override
  Widget build(BuildContext context) => const Text('Title');
}
''');
  }

  Future<void> test_accepts_a_closure_given_to_a_builder() async {
    await assertNoDiagnostics('''
import 'package:flutter/widgets.dart';

void register(Widget Function(BuildContext) builder) {}

void main() => register((context) => const Text('Title'));
''');
  }

  Future<void> test_ignores_the_tests() async {
    final path = '$testPackageRootPath/test/title_test.dart';
    newFile(path, '''
import 'package:flutter/widgets.dart';

Widget title() => const Text('Title');
''');
    await assertNoDiagnosticsInFile(path);
  }
}
