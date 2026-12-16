import { getErrorMessage } from '~/lib/app-error';
import useBackupStatus from '~/hooks/use-backup-status';
import SettingsSection from '~/components/common/settings-section';
import { useState } from 'react';
import DnButton from '~/components/common/buttons/dn-button';
import { backupWorkspace, restoreWorkspaceBackup } from '~/lib/electron/workspace-api';
import { showToast } from '~/lib/toast-manager';
import { useSelectedWorkspace } from '~/stores/use-selected-workspace';
import { useBackgroundTasks } from '~/stores/use-background-tasks';

export default function WorkspaceBackup() {
  const [busy, setBusy] = useState(false);
  const { status, error } = useBackupStatus();
  const [lastBackup, setLastBackup] = useState('');
  const tasks = useBackgroundTasks((state) => state.tasks);
  const hasRunningTask = Object.values(tasks).some((task) => task.status === 'running');

  const run = async (restore: boolean) => {
    setBusy(true);
    try {
      if (restore) {
        const result = await restoreWorkspaceBackup();
        if (result) {
          await useSelectedWorkspace.getState().setSelectedWorkspace(undefined);
          showToast('새 작업 폴더에 복원했습니다. 기존 작업 폴더는 보존됩니다.', 'success');
        }
      } else {
        const result = await backupWorkspace();
        if (result) {
          setLastBackup(result.path);
          showToast('작업 폴더 백업을 완료했습니다.', 'success');
        }
      }
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : getErrorMessage('GROOMI_ERROR:BACKUP_RESTORE_FAILED'),
        'danger',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection
      title={'원고 백업·복원'}
      description={
        '원고, 휴지통, 댓글, 이미지와 AI 설정을 백업합니다. 백업 폴더 전체를 별도 드라이브에도 보관해주세요. 복원은 새 작업 폴더를 만듭니다.'
      }
    >
      <div className='flex flex-wrap gap-3'>
        <DnButton
          disabled={busy || hasRunningTask}
          onClick={() => run(false)}
        >
          작업 폴더 백업
        </DnButton>
        <DnButton
          disabled={busy || hasRunningTask}
          variant='outlined'
          onClick={() => run(true)}
        >
          백업에서 복원
        </DnButton>
      </div>
      {hasRunningTask && (
        <p className='mt-3 text-sm text-neutral-500'>AI 작업이 끝난 뒤 백업·복원할 수 있습니다.</p>
      )}
      <p className='mt-3 text-sm text-neutral-500'>
        {error ||
          (status
            ? status.lastBackupAt
              ? `마지막 백업: ${new Date(status.lastBackupAt).toLocaleString('ko-KR')}`
              : '아직 백업 기록이 없습니다.'
            : '백업 기록을 불러오는 중입니다.')}
      </p>
      {lastBackup && (
        <p className='mt-3 break-all text-sm text-neutral-500'>최근 백업: {lastBackup}</p>
      )}
    </SettingsSection>
  );
}
