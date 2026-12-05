// Protects against a function or a method that returns a widget. Such a
// function rebuilds all its widgets with its parent and has no own element,
// key or const constructor. dcm `avoid-returning-widgets` does not report
// the private methods.
//
// Problem:
//   Widget _buildTitle(BuildContext context) => Text(title);
//
// Fix:
//   class _Title extends StatelessWidget {
//     const _Title(this.title);
//
//     final String title;
//
//     @override
//     Widget build(BuildContext context) => Text(title);
//   }
//
// The rule ignores the tests, the `@override` methods and the `of` and
// `maybeOf` lookups of an inherited widget.

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:analyzer/error/error.dart';
import 'package:mindmine_lints/src/nodes.dart';
import 'package:mindmine_lints/src/types.dart';

class NoWidgetFunctions extends AnalysisRule {
  NoWidgetFunctions()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'no_widget_functions',
    'This function returns a widget.',
    correctionMessage: 'Write a widget class.',
  );

  @override
  DiagnosticCode get diagnosticCode => code;

  @override
  void registerNodeProcessors(
    RuleVisitorRegistry registry,
    RuleContext context,
  ) {
    if (context.isInTestDirectory) return;
    final visitor = _Visitor(this);
    registry
      ..addFunctionDeclaration(this, visitor)
      ..addMethodDeclaration(this, visitor);
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitFunctionDeclaration(FunctionDeclaration node) {
    if (_returnsWidget(node.declaredFragment?.element.returnType)) {
      rule.reportAtToken(node.name);
    }
  }

  @override
  void visitMethodDeclaration(MethodDeclaration node) {
    final isInheritedWidgetLookup = const {
      'of',
      'maybeOf',
    }.contains(node.name.lexeme);
    if (!hasOverrideAnnotation(node) &&
        !isInheritedWidgetLookup &&
        _returnsWidget(node.declaredFragment?.element.returnType)) {
      rule.reportAtToken(node.name);
    }
  }
}

bool _returnsWidget(DartType? type) =>
    isTypeFromPackage(type, 'Widget', flutterPackage);
