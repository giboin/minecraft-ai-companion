// Protects against a `for`, `while` or `do` statement that changes a
// variable or a collection declared outside of the loop. Such a loop hides
// the result in a sequence of changes. A `.map`, `.where`, `.fold` or
// `List.generate` gives the result in one expression.
//
// Problem:
//   var total = 0;
//   for (final ticket in tickets) {
//     total += ticket.price;
//   }
//
// Fix:
//   final total = tickets.fold(0, (sum, ticket) => sum + ticket.price);
//
// A collection-for in a literal is correct. A loop in a `CustomPainter` or
// in a function that receives a `Canvas` is correct. A loop in a generator
// (`sync*`, `async*`) is correct: it is a lazy sequence that a hot path can
// stop early. A closure in the loop runs later, and a nested loop gets its
// own check, so the rule does not look in them.

import 'package:analyzer/analysis_rule/analysis_rule.dart';
import 'package:analyzer/analysis_rule/rule_context.dart';
import 'package:analyzer/analysis_rule/rule_visitor_registry.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/error/error.dart';
import 'package:mindmine_lints/src/nodes.dart';
import 'package:mindmine_lints/src/types.dart';

class NoMutatingLoops extends AnalysisRule {
  NoMutatingLoops()
    : super(name: code.lowerCaseName, description: code.problemMessage);

  static const code = LintCode(
    'no_mutating_loops',
    'This loop changes a variable or a collection.',
    correctionMessage: 'Use .map, .where, .fold or List.generate.',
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
      ..addForStatement(this, visitor)
      ..addWhileStatement(this, visitor)
      ..addDoStatement(this, visitor);
  }
}

class _Visitor extends SimpleAstVisitor<void> {
  const _Visitor(this.rule);

  final AnalysisRule rule;

  @override
  void visitForStatement(ForStatement node) => _check(node, node.forKeyword);

  @override
  void visitWhileStatement(WhileStatement node) =>
      _check(node, node.whileKeyword);

  @override
  void visitDoStatement(DoStatement node) => _check(node, node.doKeyword);

  void _check(Statement loop, Token keyword) {
    final isInGenerator =
        loop.thisOrAncestorOfType<FunctionBody>()?.isGenerator ?? false;
    if (isInGenerator || _isInPainter(loop)) return;
    final changesOutsideValue = descendantsOf(loop, enters: _isInLoopBody).any(
      (node) =>
          _changedElements(node).any((element) => _isOutside(element, loop)),
    );
    if (changesOutsideValue) rule.reportAtToken(keyword);
  }
}

bool _isInLoopBody(AstNode node) =>
    node is! FunctionExpression &&
    node is! ForStatement &&
    node is! WhileStatement &&
    node is! DoStatement;

const _mutatingMethods = {
  'add',
  'addAll',
  'addEntries',
  'addFirst',
  'addLast',
  'insert',
  'insertAll',
  'remove',
  'removeAt',
  'removeFirst',
  'removeLast',
  'removeRange',
  'removeWhere',
  'retainWhere',
  'clear',
  'sort',
  'shuffle',
  'putIfAbsent',
  'update',
  'updateAll',
  'write',
  'writeln',
  'writeAll',
};

Iterable<Element> _changedElements(AstNode node) => switch (node) {
  AssignmentExpression(:final leftHandSide, :final writeElement) =>
    _changedTarget(leftHandSide, writeElement),
  PostfixExpression(:final operand, :final writeElement?) ||
  PrefixExpression(
    :final operand,
    :final writeElement?,
  ) => _changedTarget(operand, writeElement),
  MethodInvocation(:final realTarget?, :final methodName)
      when _mutatingMethods.contains(methodName.name) &&
          isSdkMutableCollection(realTarget.staticType) =>
    _referencedElements(realTarget),
  _ => const [],
};

Iterable<Element> _changedTarget(Expression target, Element? writeElement) =>
    switch (target) {
      IndexExpression(target: final Expression receiver) ||
      PrefixedIdentifier(
        prefix: final Expression receiver,
      ) => _referencedElements(receiver),
      PropertyAccess(target: final receiver?)
          when receiver is! ThisExpression =>
        _referencedElements(receiver),
      _ => [?writeElement],
    };

Iterable<Element> _referencedElements(Expression expression) =>
    switch (expression) {
      SimpleIdentifier(:final element?) ||
      PrefixedIdentifier(:final element?) => [element],
      PropertyAccess(:final propertyName) => [?propertyName.element],
      _ => const [],
    };

bool _isOutside(Element element, AstNode loop) {
  final offset = switch (element) {
    LocalVariableElement() ||
    FormalParameterElement() => element.firstFragment.nameOffset,
    _ => null,
  };

  return offset == null || offset < loop.offset || offset >= loop.end;
}

bool _isInPainter(AstNode loop) {
  final enclosingClass = loop.thisOrAncestorOfType<ClassDeclaration>();
  final isCustomPainter = isTypeFromPackage(
    enclosingClass?.declaredFragment?.element.thisType,
    'CustomPainter',
    flutterPackage,
  );
  final enclosingParameters =
      loop
          .thisOrAncestorOfType<FunctionDeclaration>()
          ?.functionExpression
          .parameters ??
      loop.thisOrAncestorOfType<MethodDeclaration>()?.parameters;
  final receivesCanvas =
      enclosingParameters?.parameters.any(
        (parameter) =>
            parameter.declaredFragment?.element.type.element?.name == 'Canvas',
      ) ??
      false;

  return isCustomPainter || receivesCanvas;
}
