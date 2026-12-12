(() => {
  'use strict';

  const shareButton = document.getElementById('share-button');
  const copyButton = document.getElementById('copy-button');
  const status = document.getElementById('share-status');
  const manual = document.getElementById('manual-share');
  const urlInput = document.getElementById('share-url');
  const card = document.getElementById('share-card');
  const imageError = document.getElementById('image-error');

  const showManual = message => {
    manual.open = true;
    status.textContent = message;
    urlInput.focus();
    urlInput.select();
    urlInput.setSelectionRange(0, urlInput.value.length);
  };

  const copyLink = async () => {
    if (!navigator.clipboard || !window.isSecureContext) {
      showManual('자동 복사를 사용할 수 없어요. 선택된 링크를 직접 복사해 주세요.');
      return;
    }
    copyButton.disabled = true;
    status.textContent = '링크를 복사하고 있어요.';
    try {
      await navigator.clipboard.writeText(urlInput.value);
      status.textContent = '공개 리캡 링크를 복사했어요. 원하는 곳에 붙여넣어 주세요.';
    } catch {
      showManual('링크를 복사하지 못했어요. 선택된 링크를 직접 복사해 주세요.');
    } finally {
      copyButton.disabled = false;
    }
  };

  copyButton.hidden = false;
  copyButton.addEventListener('click', copyLink);

  if (typeof navigator.share === 'function') {
    shareButton.hidden = false;
    shareButton.addEventListener('click', async () => {
      shareButton.disabled = true;
      status.textContent = '공유 메뉴를 열고 있어요.';
      try {
        await navigator.share({ title: document.title, url: urlInput.value });
        status.textContent = '공유 메뉴를 닫았어요. 실제 전송 여부는 선택한 앱에서 확인해 주세요.';
      } catch (error) {
        if (error && error.name === 'AbortError') {
          status.textContent = '공유가 완료되지 않았어요. 필요하면 링크 복사로 공유할 수 있어요.';
        } else {
          showManual('공유 메뉴를 열지 못했어요. 링크 복사를 누르거나 선택된 링크를 직접 복사해 주세요.');
        }
      } finally {
        shareButton.disabled = false;
      }
    });
  } else {
    copyButton.classList.add('primary');
  }

  const showImageError = () => {
    card.hidden = true;
    imageError.hidden = false;
  };
  card.addEventListener('error', showImageError);
  if (card.complete && card.naturalWidth === 0) showImageError();
})();
