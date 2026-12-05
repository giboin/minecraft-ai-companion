// test_reflective_loader finds the tests by the `test_` prefix of the names.
// ignore_for_file: non_constant_identifier_names

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:mindmine_lints/src/no_mutable_collection_types.dart';
import 'package:test_reflective_loader/test_reflective_loader.dart';

import 'helpers/lint_rule_test_case.dart';

void main() => defineReflectiveTests(NoMutableCollectionTypesTest);

@reflectiveTest
class NoMutableCollectionTypesTest extends LintRuleTest {
  @override
  AbstractAnalysisRule get ruleUnderTest => NoMutableCollectionTypes();

  Future<void> test_reports_a_field_a_parameter_and_a_return_type() async {
    const code = '''
class Order {
  const Order(this.tickets);

  final List<int> tickets;

  Set<int> prices(Map<int, int> priceOfTicket) => {};
}
''';
    await assertDiagnostics(code, [
      lintAt(code, 'List<int>'),
      lintAt(code, 'Set<int>'),
      lintAt(code, 'Map<int, int>'),
    ]);
  }

  Future<void> test_reports_a_collection_in_a_type_argument() async {
    const code = '''
final Future<List<int>> prices = Future.value(const []);
''';
    await assertDiagnostics(code, [lintAt(code, 'List<int>')]);
  }

  Future<void> test_accepts_override_json_and_expressions() async {
    await assertNoDiagnostics('''
import 'package:equatable/equatable.dart';

class Ticket {
  const Ticket(this.id);

  factory Ticket.fromMap(Map<String, dynamic> map) => Ticket(map['id'] as int);

  final int id;

  Map<String, Object?> toMap() => {'id': id};

  @override
  bool operator ==(Object other) => other is List<int>;

  @override
  int get hashCode => id;
}

class Order extends Equatable {
  const Order();

  @override
  final List<Object?> props = const [];
}

int count(Object values) => (values as List<int>).length;
''');
  }

  Future<void> test_ignores_the_tests() async {
    final path = '$testPackageRootPath/test/order_test.dart';
    newFile(path, '''
final List<int> prices = [];
''');
    await assertNoDiagnosticsInFile(path);
  }
}
