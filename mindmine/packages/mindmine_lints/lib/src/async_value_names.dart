// Protects against an `AsyncValue` with a name that does not show that it
// is asynchronous. The `$` suffix tells the reader to handle the loading and
// the error states.
//
// Problem:
//   final ticketsAsync = ref.watch(ticketsProvider);
//
// Fix:
//   final tickets$ = ref.watch(ticketsProvider);

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:analyzer/error/error.dart';
import 'package:mindmine_lints/src/types.dart';

class AsyncValueNames extends AnalysisRule {
  AsyncValueNames()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'async_value_names',
    r'The name of an AsyncValue does not end with $.',
    correctionMessage: r'Replace the suffix of the name with $.',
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
      ..addVariableDeclaration(this, visitor)
      ..addRegularFormalParameter(this, visitor);
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitVariableDeclaration(VariableDeclaration node) =>
      _check(node.name, node.declaredFragment?.element.type);

  @override
  void visitRegularFormalParameter(RegularFormalParameter node) =>
      _check(node.name, node.declaredFragment?.element.type);

  void _check(Token? name, DartType? type) {
    if (name == null || name.lexeme == '_' || name.lexeme.endsWith(r'$')) {
      return;
    }
    if (isTypeFromPackage(type, 'AsyncValue', 'riverpod')) {
      rule.reportAtToken(name);
    }
  }
}
