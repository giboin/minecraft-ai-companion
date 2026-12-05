// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/async_value_names.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(AsyncValueNamesTest);

@reflectiveTest
class AsyncValueNamesTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => AsyncValueNames();

  Future<void> test_reports_a_variable_without_the_suffix() async {
    const code = '''
import 'package:riverpod/riverpod.dart';

void show() {
  const ticketsAsync = AsyncData(3);
  print(ticketsAsync);
}
''';
    await assertDiagnostics(code, [
      lintAt(code, 'ticketsAsync =', 'ticketsAsync'),
    ]);
  }

  Future<void> test_reports_a_parameter_and_a_field_without_the_suffix() async {
    const code = '''
import 'package:riverpod/riverpod.dart';

class TicketsView {
  const TicketsView(this.tickets);

  final AsyncValue<int> tickets;
}

void show(AsyncValue<int> value) {}
''';
    await assertDiagnostics(code, [
      lintAt(code, 'tickets;', 'tickets'),
      lintAt(code, 'value)', 'value'),
    ]);
  }

  Future<void> test_accepts_the_suffix() async {
    await assertNoDiagnostics(r'''
import 'package:riverpod/riverpod.dart';

void show(AsyncValue<int> tickets$) {
  const count$ = AsyncData(3);
  print(count$);
}
''');
  }
}
