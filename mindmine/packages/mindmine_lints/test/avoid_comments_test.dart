// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/avoid_comments.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(AvoidCommentsTest);

@reflectiveTest
class AvoidCommentsTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => AvoidComments();

  Future<void> test_reports_a_line_comment() async {
    const code = '''
// The price of a ticket.
const price = 12;
''';
    await assertDiagnostics(code, [lintAt(code, '// The price of a ticket.')]);
  }

  Future<void> test_reports_a_doc_comment() async {
    const code = '''
/// The price of a ticket.
const price = 12;
''';
    await assertDiagnostics(code, [lintAt(code, '/// The price of a ticket.')]);
  }

  Future<void> test_reports_a_block_comment() async {
    const code = '''
const price = /* euros */ 12;
''';
    await assertDiagnostics(code, [lintAt(code, '/* euros */')]);
  }

  Future<void> test_reports_a_block_once() async {
    const code = '''
// The price of a ticket,
// in euros.
const price = 12;
''';
    await assertDiagnostics(code, [lintAt(code, '// The price of a ticket,')]);
  }

  Future<void> test_accepts_a_directive() async {
    await assertNoDiagnostics('''
// ignore_for_file: non_constant_identifier_names
// dart format off
const price = 12; // ignore: unused_element
''');
  }

  Future<void> test_accepts_an_empty_comment_that_keeps_a_row() async {
    await assertNoDiagnostics('''
const matrix = [
  1, 0, 0, //
  0, 1, 0, //
];
''');
  }

  Future<void> test_accepts_a_generated_file() async {
    await assertNoDiagnostics('''
// GENERATED CODE - DO NOT MODIFY BY HAND

// A generated member.
const price = 12;
''');
  }
}
