// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/no_asserts.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(NoAssertsTest);

@reflectiveTest
class NoAssertsTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => NoAsserts();

  Future<void> test_reports_an_assert_statement() async {
    const code = '''
void reveal(int index) {
  assert(index >= 0);
}
''';
    await assertDiagnostics(code, [lintAt(code, 'assert(index >= 0);')]);
  }

  Future<void> test_reports_an_assert_initializer() async {
    const code = '''
class Ticket {
  Ticket(this.price) : assert(price >= 0);

  final int price;
}
''';
    await assertDiagnostics(code, [lintAt(code, 'assert(price >= 0)')]);
  }

  Future<void> test_accepts_a_handled_case() async {
    await assertNoDiagnostics('''
void reveal(int index) {
  if (index < 0) return;
}
''');
  }
}
