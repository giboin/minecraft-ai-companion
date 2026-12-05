// Protects against an `assert`. An assert runs only in debug mode, so the
// release app ignores the case that it checks. Handle the case, or make the
// types stricter so that the case cannot occur.
//
// Problem:
//   void reveal(int index) {
//     assert(index >= 0);
//     ...
//   }
//
// Fix:
//   void reveal(int index) {
//     if (index < 0) return;
//     ...
//   }

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/error/error.dart';

class NoAsserts extends AnalysisRule {
  NoAsserts()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'no_asserts',
    'An assert runs only in debug mode.',
    correctionMessage: 'Handle the case, or make the types stricter.',
  );

  @override
  DiagnosticCode get diagnosticCode => code;

  @override
  void registerNodeProcessors(
    RuleVisitorRegistry registry,
    RuleContext context,
  ) {
    final visitor = _Visitor(this);
    registry
      ..addAssertStatement(this, visitor)
      ..addAssertInitializer(this, visitor);
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitAssertStatement(AssertStatement node) => rule.reportAtNode(node);

  @override
  void visitAssertInitializer(AssertInitializer node) =>
      rule.reportAtNode(node);
}
