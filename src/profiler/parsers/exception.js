/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Parses the exception panel of a profile (_profiler/{token}?panel=exception).
// The panel embeds the ErrorHandler summary. Symfony 8.2 renders the class as
// a subtitle and the message in .exc-message; earlier versions render the
// class hierarchy as links and the message in .exception-message.
/** @param {ParentNode | null} doc
 * @returns {import('../../shared/model.js').ExceptionSummary | null}
 */
export function parseException(doc) {
  if (!doc) {
    return null;
  }
  const message = doc.querySelector('.exc-message, .exception-message')?.textContent.replace(/\s+/g, ' ').trim();
  if (!message || message.length > 32768) {
    return null;
  }
  const name = doc.querySelector('.exc-subtitle') ?? [...doc.querySelectorAll('.exception-hierarchy a')].at(-1);
  const text = name?.textContent.trim() || null;
  return {
    class: name?.querySelector('abbr')?.title || text,
    shortClass: text?.split('\\').at(-1) ?? null,
    message,
  };
}
