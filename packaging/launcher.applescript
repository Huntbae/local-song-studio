-- 로컬 작곡 스튜디오 실행기
-- 앱을 열면 서버를 켜고 브라우저로 화면을 연다. 앱을 끝내면 서버도 끈다.
property studioURL : "http://localhost:4170"

on helper()
	return "/bin/zsh " & quoted form of (POSIX path of (path to resource "start.sh"))
end helper

on run
	try
		do shell script helper() & " start"
	on error errText
		display dialog "로컬 작곡 스튜디오를 시작하지 못했습니다." & return & return & errText buttons {"확인"} default button 1 with icon stop
		quit
		return
	end try
	open location studioURL
end run

-- Dock의 아이콘을 다시 누르면 화면을 다시 연다
on reopen
	open location studioURL
end reopen

-- 서버가 꺼졌으면 앱도 끝낸다
on idle
	try
		do shell script helper() & " alive"
	on error
		quit
	end try
	return 10
end idle

on quit
	try
		do shell script helper() & " stop"
	end try
	continue quit
end quit
