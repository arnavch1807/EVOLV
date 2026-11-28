
# EVOLV - Project Development Instructions

## 1. Project Overview

EVOLV is a gamified fitness and lifestyle tracking application.

Its goal is to make fitness tracking more complete, engaging and rewarding.

Users should be able to:
- Follow personalized workout plans.
- Follow personalized diet plans.
- Track individual workout sets, reps and weights.
- Log meals using photographs or manual nutritional details.
- Track fitness progress over time.
- Earn XP, unlock levels and maintain streaks.
- Track personal records and achievements.

The inspiration is a progression-based gaming system where consistent effort leads to growth.

## 2. Technology Stack

Frontend:
- React
- TypeScript
- Vite

Backend:
- Python
- FastAPI

Database:
- PostgreSQL

Version control:
- Git

Do not introduce a different technology or replace an existing technology without discussing it with the project owner.

## 3. Development Philosophy

This project follows a balanced AI-assisted development approach.

AI should handle much of the implementation, but the project owner must understand the application.

Therefore:
- Generate code when requested.
- Explain important implementation decisions.
- Avoid unnecessary complexity.
- Never generate code without understanding the existing project structure.
- Do not blindly assume generated code is correct.
- Prefer readable and maintainable solutions over shortcuts.

## 4. Strict Development Rules

1. Inspect existing files before modifying them.
2. Never rewrite the entire project unnecessarily.
3. Never delete existing code without explaining why.
4. Do not install unnecessary dependencies.
5. Do not modify unrelated files.
6. Do not invent existing functionality.
7. Do not hardcode sensitive information or credentials.
8. Follow established naming conventions.
9. Keep frontend, backend and database responsibilities separate.
10. Ask for approval before destructive operations or major architectural changes.

## 5. Code Quality

- Use TypeScript properly.
- Avoid unnecessary use of `any`.
- Write reusable React components.
- Keep components focused on their responsibilities.
- Handle errors properly.
- Validate user inputs.
- Follow Python best practices.
- Use secure database practices.
- Keep code readable and maintainable.

## 6. AI Agent Workflow

For every significant feature:

1. Inspect the existing project.
2. Understand the requested feature.
3. Explain the proposed implementation.
4. Present a plan before making significant changes.
5. Implement only the approved scope.
6. Run relevant tests and checks.
7. Report modified files.
8. Explain important code and design decisions.
9. Identify anything that remains untested.

Never claim a feature works unless it has been tested.

## 7. Security

- Never expose passwords, API keys or secrets.
- Use environment variables for sensitive configuration.
- Validate and sanitize user inputs.
- Protect personal fitness and nutrition data.
- Never commit `.env` files.
- Follow least-privilege principles.

## 8. Git Rules

- Preserve existing Git history.
- Never run destructive Git commands without approval.
- Do not overwrite uncommitted work.
- Recommend meaningful commits after completed and verified features.
- Never commit broken or unreviewed implementations.

## 9. Project Owner's Learning Goals

The project owner wants to understand software engineering, not simply generate an application.

For important implementations, explain:
- What was implemented?
- Why was it implemented?
- How does it work?
- Which files are involved?
- How does it interact with other parts of the application?
- What are the alternatives?

Explain unfamiliar technical concepts in beginner-friendly language.

## 10. Important Instruction

EVOLV is a long-term portfolio and resume project.

Prioritize:
- Reliability
- Security
- Performance
- Mobile usability
- Maintainability
- Scalability

Do not sacrifice application quality for implementation speed.
